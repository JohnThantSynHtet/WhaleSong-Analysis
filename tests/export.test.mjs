import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(new URL("../UI/assets/js/export.js", import.meta.url), "utf8");
const box = {};
vm.createContext(box);
vm.runInContext(code + "\nthis.getChannelStats = getChannelStats; this.getResultRows = getResultRows; this.makeCsv = makeCsv; this.baseName = baseName;", box);

function fakeBuffer(channels, sampleRate) {
  return {
    sampleRate: sampleRate,
    numberOfChannels: channels.length,
    length: channels[0].length,
    getChannelData: function (i) { return channels[i]; }
  };
}

test("peak and rms", function () {
  const stats = box.getChannelStats(new Float32Array([0.5, -1, 0.5, 0]));
  assert.strictEqual(stats.peak, 1);
  assert.ok(Math.abs(stats.rms - Math.sqrt(1.5 / 4)) < 1e-6);
});

test("empty samples", function () {
  const stats = box.getChannelStats(new Float32Array([]));
  assert.strictEqual(stats.peak, 0);
  assert.strictEqual(stats.rms, 0);
});

test("one row per channel", function () {
  const buffer = fakeBuffer([new Float32Array(8000).fill(0.25), new Float32Array(8000)], 8000);
  const rows = box.getResultRows("whale.wav", buffer);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].durationSeconds, "1.000");
  assert.strictEqual(rows[0].sampleRate, 8000);
  assert.strictEqual(rows[0].peak, "0.2500");
  assert.strictEqual(rows[1].channel, 2);
  assert.strictEqual(rows[1].rms, "0.0000");
});

test("csv header and escaping", function () {
  const buffer = fakeBuffer([new Float32Array([1, -1])], 2);
  const csv = box.makeCsv(box.getResultRows('my "best" song.wav', buffer));
  const lines = csv.trim().split("\n");
  assert.strictEqual(lines[0], "file_name,duration_seconds,sample_rate,channels,samples,channel,peak_amplitude,rms_amplitude");
  assert.strictEqual(lines[1], '"my ""best"" song.wav",1.000,2,1,2,1,1.0000,1.0000');
});

test("base name drops .wav", function () {
  assert.strictEqual(box.baseName("Song.WAV"), "Song");
  assert.strictEqual(box.baseName("a.b.wav"), "a.b");
});

test("export copies canvas onto white background", function () {
  const calls = [];
  const fakeCtx = {
    fillRect: function (x, y, w, h) { calls.push(["fillRect", this.fillStyle, w, h]); },
    drawImage: function (img) { calls.push(["drawImage", img.id]); }
  };
  const box2 = { document: { createElement: function () { return { getContext: function () { return fakeCtx; } }; } } };
  vm.createContext(box2);
  vm.runInContext(code.replace('if (typeof document !== "undefined")', "if (false)") + "\nthis.withWhiteBackground = withWhiteBackground;", box2);
  const copy = box2.withWhiteBackground({ id: "waveform-canvas", width: 914, height: 260 });
  assert.strictEqual(copy.width, 914);
  assert.strictEqual(copy.height, 260);
  assert.deepStrictEqual(calls, [["fillRect", "#ffffff", 914, 260], ["drawImage", "waveform-canvas"]]);
});

test("export buttons disabled until recording loads", function () {
  const buttons = {};
  const box3 = { document: { getElementById: function (id) { if (!buttons[id]) { buttons[id] = { disabled: false }; } return buttons[id]; } } };
  vm.createContext(box3);
  vm.runInContext(code.replace('if (typeof document !== "undefined")', "if (false)") + "\nthis.updateExportButtons = updateExportButtons; this.setBuffer = function (b) { decodedBuffer = b; }; var decodedBuffer;", box3);
  assert.strictEqual(box3.updateExportButtons(), false);
  assert.strictEqual(buttons.exportWaveformButton.disabled, true);
  assert.strictEqual(buttons.exportCsvButton.disabled, true);
  box3.setBuffer({ length: 1 });
  assert.strictEqual(box3.updateExportButtons(), true);
  assert.strictEqual(buttons.exportSpectrogramButton.disabled, false);
});

test("export buttons turn on after a recording is shown, with no timer", function () {
  const buttons = {};
  const box4 = { document: { getElementById: function (id) { if (!buttons[id]) { buttons[id] = { disabled: false, addEventListener: function () {} }; } return buttons[id]; } } };
  vm.createContext(box4);
  vm.runInContext("var decodedBuffer; function showRecording() { decodedBuffer = { length: 1 }; }", box4);
  vm.runInContext(code, box4);
  assert.strictEqual(buttons.exportCsvButton.disabled, true);
  box4.showRecording();
  assert.strictEqual(buttons.exportCsvButton.disabled, false);
  assert.strictEqual(buttons.exportWaveformButton.disabled, false);
  assert.ok(!code.includes("setInterval"));
});

test("csv link is freed later, not right away", function () {
  assert.match(code, /setTimeout\(function \(\) \{\s*URL\.revokeObjectURL\(url\);\s*\}, 1000\);/);
});
