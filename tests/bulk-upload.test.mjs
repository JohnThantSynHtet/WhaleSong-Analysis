import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import * as validation from "../UI/assets/js/audio/wav-validation.js";

// Same approach as recording-loading.test.mjs: run the real browser scripts in a vm with a tiny DOM mock.
function buffer(peak = 0.5) {
  return { length: 4, numberOfChannels: 1,
    getChannelData: () => Float32Array.from([peak, -peak, peak, -peak]) };
}

function app() {
  const elements = new Map();
  const audios = [], revoked = [], decodes = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: id === "waveform-canvas" || id === "errorMessage" || id === "fileList",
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
    document: { getElementById: element, querySelector: () => ({}) },
    Audio, AudioContext: class { decodeAudioData() { return decodes.shift(); } },
    URL: { createObjectURL: file => `blob:${file.name}`, revokeObjectURL: url => revoked.push(url) },
    fetch: async () => ({ arrayBuffer: async () => new ArrayBuffer(12) }),
    width: 2, console: { error() {} },
    importModule: async path => path.includes("wav-validation") ? validation : {
      computeSpectrogram() { return {}; }, renderSpectrogram() {},
    },
  });
  const script = readFileSync(new URL("../UI/assets/js/script.js", import.meta.url), "utf8");
  vm.runInContext(script.replaceAll("import(", "importModule("), context);
  vm.runInContext(readFileSync(new URL("../UI/assets/js/visualizer.js", import.meta.url), "utf8"), context);
  const read = expression => vm.runInContext(expression, context);
  async function pick(files) {
    element("audioFileInput").files = files;
    element("audioFileInput").value = "C:\\fakepath\\" + files[0]?.name;
    await element("audioFileInput").listeners.change();
  }
  // Simulate a click on the list button at this index (event delegation on #fileList).
  function clickName(index) {
    const button = { dataset: { index: String(index) } };
    element("fileList").listeners.click({ target: { closest: () => button } });
    return audios.at(-1);
  }
  async function finishLoading(audio, peak = 0.5) {
    decodes.push(Promise.resolve(buffer(peak)));
    await audio.emit("loadedmetadata");
  }
  return { element, read, pick, clickName, finishLoading, audios, revoked, decodes };
}

const wav = (name, size = 100, header = "RIFF....WAVE") => ({
  name, size,
  slice: () => ({ arrayBuffer: async () => Uint8Array.from(Buffer.from(header)).buffer }),
});

test("multi-select lists only valid files and names every rejected file", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("notes.txt"), wav("two.WAV"), wav("empty.wav", 0)]);
  assert.equal(a.read("uploadedFiles.length"), 2);
  assert.match(a.element("fileList").innerHTML, /one\.wav/);
  assert.match(a.element("fileList").innerHTML, /two\.WAV/);
  assert.doesNotMatch(a.element("fileList").innerHTML, /notes\.txt|empty\.wav/);
  assert.equal(a.element("fileList").hidden, false);
  assert.equal(a.element("errorMessage").hidden, false);
  assert.match(a.element("errorMessage").textContent, /notes\.txt: Unsupported file type/);
  assert.match(a.element("errorMessage").textContent, /empty\.wav: The selected WAV file is empty/);
  assert.equal(a.audios.length, 1, "only the first valid file starts loading");
  assert.equal(a.audios[0].src, "blob:one.wav");
});

test("first file is selected and shown without autoplay", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("two.wav")]);
  assert.equal(a.read("selectedIndex"), -1);
  assert.doesNotMatch(a.element("fileList").innerHTML, /file-list-item selected/);
  await a.finishLoading(a.audios[0]);
  assert.match(a.element("fileList").innerHTML, /class="file-list-item selected" data-index="0"/);
  assert.equal(a.read("audioElement"), a.audios[0]);
  assert.match(a.element("recordingInfo").innerHTML, /one\.wav/);
  assert.equal(a.audios[0].paused, true);
  assert.equal(a.element("playButton").disabled, false);
});

test("clicking a name loads that file and plays it once ready", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("two.wav"), wav("three.wav")]);
  await a.finishLoading(a.audios[0]);
  const third = a.clickName(2);
  assert.equal(third.src, "blob:three.wav");
  assert.match(a.element("fileList").innerHTML, /class="file-list-item selected" data-index="0"/);
  assert.equal(a.read("audioElement"), a.audios[0], "old recording stays until the new one is ready");
  await a.finishLoading(third);
  assert.match(a.element("fileList").innerHTML, /class="file-list-item selected" data-index="2"/);
  assert.equal(a.read("audioElement"), third);
  assert.equal(third.paused, false);
  assert.equal(a.element("playButton").textContent, "❚❚ Pause");
  assert.deepEqual(a.revoked, ["blob:one.wav"]);
});

test("file names are escaped in the list", async () => {
  const a = app();
  await a.pick([wav('<img src=x onerror="alert(1)">&.wav')]);
  assert.doesNotMatch(a.element("fileList").innerHTML, /<img/);
  assert.match(a.element("fileList").innerHTML, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&amp;\.wav/);
});

test("an all-invalid batch keeps the previous list and recording", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("two.wav")]);
  await a.finishLoading(a.audios[0]);
  const listBefore = a.element("fileList").innerHTML;
  await a.pick([wav("song.mp3"), wav("big.wav", 50 * 1024 * 1024 + 1)]);
  assert.equal(a.element("fileList").innerHTML, listBefore);
  assert.equal(a.read("audioElement"), a.audios[0]);
  assert.equal(a.audios.length, 1);
  assert.match(a.element("errorMessage").textContent, /song\.mp3: .*big\.wav: The selected WAV file is larger than 50 MB/);
});

test("the input is cleared so the same files can be picked again", async () => {
  const a = app();
  await a.pick([wav("one.wav")]);
  assert.equal(a.element("audioFileInput").value, "");
  await a.pick([wav("one.wav")]);
  assert.equal(a.audios.length, 2);
});

test("two different files with the same name stay separate", async () => {
  const a = app();
  const first = wav("same.wav"), second = wav("same.wav", 200);
  await a.pick([first, second]);
  await a.finishLoading(a.audios[0]);
  const candidate = a.clickName(1);
  assert.equal(a.read("selectedIndex"), 0);
  await a.finishLoading(candidate);
  assert.equal(a.read("uploadedFiles[selectedIndex]") === a.read("uploadedFiles[1]"), true);
  assert.equal(a.read("uploadedFiles[1].size"), 200);
});

test("rapid clicks: only the last file is shown, earlier candidates are released", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("two.wav"), wav("three.wav")]);
  await a.finishLoading(a.audios[0]);
  const two = a.clickName(1);
  const three = a.clickName(2);
  await a.finishLoading(three, 0.75);
  await a.finishLoading(two, 0.25); // finishes late: must not replace three
  assert.equal(a.read("audioElement"), three);
  assert.match(a.element("recordingInfo").innerHTML, /three\.wav/);
  assert.deepEqual(a.revoked.sort(), ["blob:one.wav", "blob:two.wav"]);
  assert.equal(two.paused, true);
});

test("a failed click shows an error and keeps the current recording playable", async () => {
  const a = app();
  await a.pick([wav("one.wav"), wav("fake.wav")]);
  await a.finishLoading(a.audios[0]);
  const fake = a.clickName(1);
  const listBefore = a.element("fileList").innerHTML;
  await fake.emit("error");
  assert.equal(a.read("selectedIndex"), 0);
  assert.equal(a.element("fileList").innerHTML, listBefore);
  assert.equal(a.read("audioElement"), a.audios[0]);
  assert.equal(a.element("errorMessage").textContent, "The recording could not be opened.");
  assert.equal(a.element("errorMessage").hidden, false);
  assert.deepEqual(a.revoked, ["blob:fake.wav"]);
  a.element("playButton").onclick();
  assert.equal(a.audios[0].paused, false);
});

test("batch header and read errors preserve valid file order and duplicate identities", async () => {
  const a = app();
  const first = wav("same.wav"), second = wav("same.wav", 200);
  const unreadable = { ...wav("unreadable.wav"), slice() { throw new Error("Read failed"); } };
  await a.pick([wav("fake.wav", 100, "not a WAV"), first, unreadable, second]);
  assert.deepEqual(Array.from(a.read("uploadedFiles")), [first, second]);
  assert.match(a.element("errorMessage").textContent, /fake\.wav: .*RIFF\/WAVE header/);
  assert.match(a.element("errorMessage").textContent, /unreadable\.wav: .*could not be read/);
  assert.equal(a.audios.length, 1);
  await a.finishLoading(a.audios[0]);
  const candidate = a.clickName(1);
  await a.finishLoading(candidate);
  assert.equal(a.read("uploadedFiles[selectedIndex]"), second);
});

test("a failed replacement batch keeps previous entries and the active selection", async () => {
  const a = app();
  await a.pick([wav("A.wav"), wav("other.wav")]);
  await a.finishLoading(a.audios[0]);
  a.element("playButton").onclick();
  const listBefore = a.element("fileList").innerHTML;
  await a.pick([wav("B.wav")]);
  assert.ok(a.element("fileList").innerHTML.startsWith(listBefore));
  assert.match(a.element("fileList").innerHTML, /B\.wav/);
  const pendingList = a.element("fileList").innerHTML;
  await a.audios[1].emit("error");
  assert.equal(a.element("fileList").innerHTML, pendingList);
  assert.equal(a.read("selectedIndex"), 0);
  assert.equal(a.read("audioElement"), a.audios[0]);
  assert.equal(a.audios[0].paused, false);
});

for (const failure of ["media", "decode"]) {
  test(`active A survives corrupt B ${failure} failure and accepted C remains selectable`, async () => {
    const a = app();
    await a.pick([wav("other.wav"), wav("A.wav")]);
    await a.finishLoading(a.audios[0]);
    const active = a.clickName(1);
    await a.finishLoading(active);
    active.currentTime = 10;
    await active.emit("timeupdate");
    const snapshot = () => ({
      audio: a.read("audioElement"), url: a.read("audioObjectURL"),
      decoded: a.read("decodedBuffer"), amps: a.read("ampArray"),
      selected: a.read("selectedIndex"), metadata: a.element("recordingInfo").innerHTML,
      progress: a.element("progressBar").value, time: a.element("currentTime").textContent,
      duration: a.element("durationTime").textContent, play: a.element("playButton").textContent,
      disabled: ["playButton", "stopButton", "progressBar"].map(id => a.element(id).disabled),
      waveformHidden: a.element("waveform-canvas").hidden,
      spectrogramHidden: a.element("spectrogramCanvas").hidden,
      spectrogramStatus: a.element("spectrogramStatus").textContent,
    });
    const before = snapshot();
    await a.pick([wav("B-corrupt.wav"), wav("C-valid.wav")]);
    const corrupt = a.audios.at(-1);
    assert.deepEqual(Array.from(a.read("getUploadedFileNames()")),
      ["other.wav", "A.wav", "B-corrupt.wav", "C-valid.wav"]);
    assert.deepEqual(snapshot(), before);
    if (failure === "media") await corrupt.emit("error");
    else {
      a.decodes.push(Promise.reject(new Error("Corrupt audio")));
      await corrupt.emit("loadedmetadata");
    }
    assert.deepEqual(snapshot(), before);
    assert.equal(active.paused, false);
    assert.equal(active.pauseCalls, 0);
    assert.match(a.element("fileList").innerHTML, /file-list-item selected" data-index="1">A\.wav/);
    assert.match(a.element("fileList").innerHTML, /data-index="3">C-valid\.wav/);
    assert.equal(a.revoked.includes("blob:A.wav"), false);
    assert.equal(a.revoked.filter(url => url === "blob:B-corrupt.wav").length, 1);

    const candidate = a.clickName(3);
    assert.equal(candidate.src, "blob:C-valid.wav");
    assert.deepEqual(snapshot(), before);
    await a.finishLoading(candidate);
    assert.equal(a.read("audioElement"), candidate);
    assert.equal(candidate.paused, false);
    assert.match(a.element("recordingInfo").innerHTML, /C-valid\.wav/);
    assert.match(a.element("fileList").innerHTML, /file-list-item selected" data-index="3">C-valid\.wav/);
    assert.equal(active.pauseCalls, 1);
    assert.equal(a.revoked.filter(url => url === "blob:A.wav").length, 1);
  });
}

test("a slower batch cannot overwrite a newer batch or its errors", async () => {
  const a = app();
  let releaseHeader;
  const slow = { ...wav("old.wav"), slice: () => ({
    arrayBuffer: () => new Promise(resolve => { releaseHeader = resolve; }),
  }) };
  const pending = a.pick([slow, wav("old.txt")]);
  await new Promise(resolve => setImmediate(resolve));
  await a.pick([wav("new.wav")]);
  await a.finishLoading(a.audios[0]);
  releaseHeader(Uint8Array.from(Buffer.from("RIFF....WAVE")).buffer);
  await pending;
  assert.equal(a.read("uploadedFiles[0].name"), "new.wav");
  assert.equal(a.audios.length, 1);
  assert.equal(a.element("errorMessage").hidden, true);
});
