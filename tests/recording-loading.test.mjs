import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import * as validation from "../UI/assets/js/audio/wav-validation.js";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function buffer(peak = 0.5) {
  return { length: 4, numberOfChannels: 1,
    getChannelData: () => Float32Array.from([peak, -peak, peak, -peak]) };
}

function app(spectrogramImport, uiFeatures = false, storageFails = false) {
  const elements = new Map();
  const audios = [], revoked = [], decodes = [], fetches = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: id === "waveform-canvas" || id === "errorMessage",
      disabled: true, value: 0, textContent: "", innerHTML: "", files: [],
      style: { setProperty() {} }, listeners: {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
      click() {},
    });
    return elements.get(id);
  }
  class Audio {
    constructor(src) {
      this.src = src; this.paused = true; this.currentTime = 0;
      this.duration = 60; this.listeners = new Map(); this.pauseCalls = 0;
      audios.push(this);
    }
    addEventListener(type, fn, options) { this.listeners.set(type, { fn, once: options?.once }); }
    removeEventListener(type, fn) {
      if (this.listeners.get(type)?.fn === fn) this.listeners.delete(type);
    }
    async emit(type) {
      const listener = this.listeners.get(type);
      if (listener?.once) this.listeners.delete(type);
      await listener?.fn();
    }
    pause() { this.pauseCalls++; this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
  }
  const context = vm.createContext({
    document: {
      getElementById: id => id === "dashboardList" ? null : element(id),
      querySelector: () => ({}), querySelectorAll: () => [],
    },
    localStorage: { setItem() { if (storageFails) throw new Error("Storage unavailable"); } },
    WhaleAnalysis: class {
      select(file, channels) { this.selected = file; this.channels = channels; }
    },
    Audio, AudioContext: class { decodeAudioData() { return decodes.shift(); } },
    URL: { createObjectURL: file => `blob:${file.name}`, revokeObjectURL: url => revoked.push(url) },
    fetch: async url => {
      fetches.push(url);
      return { arrayBuffer: async () => new ArrayBuffer(12) };
    },
    width: 2, console: { error() {} },
    importModule: async path => path.includes("wav-validation") ? validation : spectrogramImport ? spectrogramImport() : {
      computeSpectrogram() { return {}; }, renderSpectrogram() {},
    },
  });
  // Replace only module loading so the real browser scripts can run without a server.
  const script = readFileSync(new URL("../UI/assets/js/script.js", import.meta.url), "utf8");
  vm.runInContext(script.replaceAll("import(", "importModule("), context);
  vm.runInContext(readFileSync(new URL("../UI/assets/js/visualizer.js", import.meta.url), "utf8"), context);
  if (uiFeatures) {
    for (const name of ["search", "export", "precise-time", "dashboard", "zoom"]) {
      vm.runInContext(readFileSync(new URL(`../UI/assets/js/${name}.js`, import.meta.url), "utf8"), context);
    }
  }
  const read = expression => vm.runInContext(expression, context);
  async function select(name) {
    element("audioFileInput").files = [{ name, size: 100,
      slice: () => ({ arrayBuffer: async () => Uint8Array.from(Buffer.from("RIFF....WAVE")).buffer }),
    }];
    await element("audioFileInput").listeners.change();
    return audios.at(-1);
  }
  async function loadA() {
    const audio = await select("A.wav");
    decodes.push(Promise.resolve(buffer()));
    await audio.emit("loadedmetadata");
    return audio;
  }
  function snapshot() {
    return {
      analysisFile: read("analysisPanel.selected"),
      audio: read("audioElement"), decoded: read("decodedBuffer"), amps: read("ampArray"),
      selectedIndex: read("selectedIndex"),
      metadata: element("recordingInfo").innerHTML,
      waveformHidden: element("waveform-canvas").hidden,
      emptyHidden: element("no-waveform").hidden,
      progress: element("progressBar").value,
      time: element("currentTime").textContent,
      duration: element("durationTime").textContent,
      play: element("playButton").textContent,
      spectrogramHidden: element("spectrogramCanvas").hidden,
      spectrogramStatus: element("spectrogramStatus").textContent,
      disabled: ["playButton", "stopButton", "progressBar"].map(id => element(id).disabled),
    };
  }
  return { element, read, select, loadA, snapshot, decodes, revoked, fetches };
}

test("A survives B media failure before metadata and remains playable", async () => {
  const a = app(); const audio = await a.loadA(); const before = a.snapshot();
  const candidate = await a.select("B.wav");
  await candidate.emit("error");
  assert.deepEqual(a.snapshot(), before);
  assert.equal(audio.pauseCalls, 0);
  assert.deepEqual(a.revoked, ["blob:B.wav"]);
  assert.equal(a.element("errorMessage").textContent, "The recording could not be opened.");
  assert.equal(a.element("errorMessage").hidden, false);
  assert.equal(a.element("audioFileInput").value, "");
  a.element("playButton").onclick();
  assert.equal(audio.paused, false);
});

for (const failure of ["decode", "amplitude calculation"]) {
  test(`A survives B ${failure} failure after metadata`, async () => {
    const a = app(); await a.loadA(); const before = a.snapshot();
    const candidate = await a.select("B.wav"); candidate.duration = 120;
    const pending = deferred(); a.decodes.push(pending.promise);
    const loading = candidate.emit("loadedmetadata");
    assert.deepEqual(a.snapshot(), before);
    if (failure === "decode") pending.reject(new Error("Corrupt audio"));
    else pending.resolve({ ...buffer(), getChannelData() { throw new Error("Processing failed"); } });
    await loading;
    assert.deepEqual(a.snapshot(), before);
    assert.deepEqual(a.revoked, ["blob:B.wav"]);
    assert.equal(a.element("errorMessage").hidden, false);
  });
}

test("B replaces A only after metadata and waveform preparation succeed", async () => {
  const a = app(); const oldAudio = await a.loadA(); const before = a.snapshot();
  const candidate = await a.select("B.wav"); candidate.duration = 120;
  const pending = deferred(); a.decodes.push(pending.promise);
  const loading = candidate.emit("loadedmetadata");
  assert.deepEqual(a.snapshot(), before);
  assert.equal(oldAudio.pauseCalls, 0);
  const decoded = buffer(0.75); pending.resolve(decoded); await loading;
  assert.equal(a.read("audioElement"), candidate);
  assert.equal(a.read("decodedBuffer"), decoded);
  assert.deepEqual(Array.from(a.read("ampArray"), pair => Array.from(pair)), [[0.75, -0.75], [0.75, -0.75]]);
  assert.match(a.element("recordingInfo").innerHTML, /B.wav/);
  assert.equal(a.element("durationTime").textContent, "02:00");
  assert.equal(oldAudio.pauseCalls, 1);
  assert.equal(a.element("progressBar").value, 0);
  assert.equal(a.element("playButton").textContent, "▶ Play");
  assert.equal(a.element("waveform-canvas").hidden, false);
  assert.deepEqual(a.revoked, ["blob:A.wav"]);
  a.element("playButton").onclick(); assert.equal(candidate.paused, false);
  candidate.currentTime = 5; await candidate.emit("timeupdate");
  assert.equal(a.element("currentTime").textContent, "00:05");
});

for (const stage of ["media", "decode"]) {
  test(`empty state survives candidate ${stage} failure`, async () => {
    const a = app(); const before = a.snapshot(); const candidate = await a.select("B.wav");
    if (stage === "media") await candidate.emit("error");
    else {
      const pending = deferred(); a.decodes.push(pending.promise);
      const loading = candidate.emit("loadedmetadata");
      pending.reject(new Error("Corrupt")); await loading;
    }
    assert.deepEqual(a.snapshot(), before);
    assert.equal(a.read("audioElement"), null);
    assert.equal(a.element("errorMessage").hidden, false);
    assert.deepEqual(a.revoked, ["blob:B.wav"]);
  });
}

test("playing A keeps progressing while B is pending and after B fails", async () => {
  const a = app(); const audio = await a.loadA();
  a.element("playButton").onclick(); audio.currentTime = 10;
  const candidate = await a.select("B.wav");
  await audio.emit("timeupdate");
  assert.equal(a.element("progressBar").value, 10);
  await candidate.emit("error");
  assert.equal(audio.paused, false); assert.equal(audio.pauseCalls, 0);
  assert.equal(audio.currentTime, 10);
  audio.currentTime = 11; await audio.emit("timeupdate");
  assert.equal(a.element("currentTime").textContent, "00:11");
  assert.equal(a.element("playButton").textContent, "❚❚ Pause");
  await audio.emit("ended");
  assert.equal(audio.currentTime, 0);
  assert.equal(a.element("playButton").textContent, "▶ Play");
});

test("media failure during decoding cannot commit B when decoding later succeeds", async () => {
  const a = app(); await a.loadA(); const before = a.snapshot();
  const candidate = await a.select("B.wav");
  const pending = deferred(); a.decodes.push(pending.promise);
  const loading = candidate.emit("loadedmetadata");
  await candidate.emit("error"); pending.resolve(buffer(0.75)); await loading;
  assert.deepEqual(a.snapshot(), before);
  assert.deepEqual(a.revoked, ["blob:B.wav"]);
});

test("a committed recording no longer runs candidate cleanup on a media error", async () => {
  const a = app(); const audio = await a.loadA(); const before = a.snapshot();
  assert.equal(audio.listeners.has("error"), false);
  assert.equal(audio.listeners.has("loadedmetadata"), false);
  await audio.emit("error");
  assert.deepEqual(a.snapshot(), before);
  assert.deepEqual(a.revoked, []);
});

for (const settlement of ["resolve", "reject"]) {
  test(`old play promise ${settlement} cannot change a playing replacement's controls`, async () => {
    const a = app(); const oldAudio = await a.loadA();
    const pending = deferred();
    oldAudio.play = () => pending.promise;
    a.element("playButton").onclick();
    const replacement = await a.select("B.wav");
    a.decodes.push(Promise.resolve(buffer()));
    await replacement.emit("loadedmetadata");
    a.element("playButton").onclick();
    const before = a.snapshot();
    pending[settlement](new Error("Aborted playback"));
    await Promise.resolve();
    assert.deepEqual(a.snapshot(), before);
    assert.equal(replacement.paused, false);
  });
}

test("a stale candidate is discarded before waveform decoding", async () => {
  const a = app(); await a.loadA();
  const stale = await a.select("B.wav");
  const current = await a.select("C.wav");
  const fetchesBefore = a.fetches.length;
  await stale.emit("loadedmetadata");
  assert.equal(a.fetches.length, fetchesBefore);
  assert.deepEqual(a.revoked, ["blob:B.wav"]);
  assert.equal(stale.listeners.has("error"), false);
  a.decodes.push(Promise.resolve(buffer(0.75)));
  await current.emit("loadedmetadata");
  assert.equal(a.read("audioElement"), current);
  assert.deepEqual(a.revoked, ["blob:B.wav", "blob:A.wav"]);
});

test("waveform decoding that finishes late cannot overwrite a newer recording", async () => {
  const a = app(); await a.loadA();
  const stale = await a.select("B.wav");
  const pending = deferred(); a.decodes.push(pending.promise);
  const loading = stale.emit("loadedmetadata");
  await new Promise(resolve => setImmediate(resolve));
  const current = await a.select("C.wav");
  a.decodes.push(Promise.resolve(buffer(0.75)));
  await current.emit("loadedmetadata");
  const before = a.snapshot();
  pending.resolve(buffer(0.25)); await loading;
  assert.deepEqual(a.snapshot(), before);
  assert.deepEqual(a.revoked, ["blob:A.wav", "blob:B.wav"]);
});

test("a delayed spectrogram import cannot publish over a newer recording", async () => {
  const pending = deferred(), rendered = [];
  const module = {
    computeSpectrogram(buffer) { return buffer; },
    renderSpectrogram(canvas, buffer) { rendered.push(buffer); },
  };
  let imports = 0;
  const a = app(() => ++imports === 1 ? pending.promise : Promise.resolve(module));
  await a.loadA();
  const current = await a.select("B.wav");
  const decoded = buffer(0.75);
  a.decodes.push(Promise.resolve(decoded));
  await current.emit("loadedmetadata");
  await new Promise(resolve => setImmediate(resolve));
  const before = a.snapshot();
  pending.resolve(module);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(rendered, [decoded]);
  assert.deepEqual(a.snapshot(), before);
});

 test("analysis selection changes only when a prepared recording is published", async () => {
  const a = app(); await a.loadA();
  assert.equal(a.read("analysisPanel.selected.name"), "A.wav");
  const candidate = await a.select("B.wav");
  assert.equal(a.read("analysisPanel.selected.name"), "A.wav");
  a.decodes.push(Promise.resolve(buffer()));
  await candidate.emit("loadedmetadata");
  assert.equal(a.read("analysisPanel.selected.name"), "B.wav");
  assert.equal(a.read("analysisPanel.channels"), 1);
});

for (const storageFails of [false, true]) {
  test(`combined UI callbacks preserve ML selection and failed replacements (storage failure: ${storageFails})`, async () => {
    const a = app(undefined, true, storageFails);
    await a.loadA();
    assert.equal(a.read("analysisPanel.selected.name"), "A.wav");
    assert.equal(a.element("exportCsvButton").disabled, false);
    a.read("setZoom(2)");
    const before = a.snapshot();
    const failed = await a.select("B.wav");
    await failed.emit("error");
    assert.deepEqual(a.snapshot(), before);
    assert.equal(a.read("zoomLevel"), 2);
    const accepted = await a.select("C.wav");
    a.decodes.push(Promise.resolve(buffer()));
    await accepted.emit("loadedmetadata");
    assert.equal(a.read("analysisPanel.selected.name"), "C.wav");
    assert.equal(a.read("zoomLevel"), 1);
    assert.equal(a.element("preciseTime").textContent, "00:00.000");
  });
}
