import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

function read(name) {
  return readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");
}

const page = "function escapeHtml(text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;'); }" +
  "var decodedBuffer = null; var selectedIndex = -1; var uploadedFiles = []; var shown = 0; function showRecording() { shown++; }";

function run(c) {
  c.button = { disabled: true, addEventListener() {} };
  c.document = { getElementById() { return c.button; } };
  vm.createContext(c);
  vm.runInContext(page, c);
  vm.runInContext(read("report.js"), c);
  return c;
}

function wavHeader(sampleRate, extraChunk) {
  const buffer = new ArrayBuffer(extraChunk ? 56 : 44);
  const view = new DataView(buffer);
  function put(offset, text) {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }
  let offset = 12;
  if (extraChunk) {
    put(12, "LIST");
    view.setUint32(16, 4, true);
    offset = 24;
  }
  put(offset, "fmt ");
  view.setUint32(offset + 4, 16, true);
  view.setUint32(offset + 12, sampleRate, true);
  return buffer;
}

function info(notes, images) {
  return {
    name: "whale <1>.wav", date: "10/17/2026", duration: 6, sampleRate: 22050, channels: 1, samples: 132300,
    rows: [{ channel: 1, peak: "0.7804", rms: "0.2719" }], notes: notes, images: images
  };
}

test("sample rate is read from the wav header, even after other chunks", () => {
  const c = run({});
  assert.equal(c.getWavSampleRate(wavHeader(22050, false)), 22050);
  assert.equal(c.getWavSampleRate(wavHeader(48000, true)), 48000);
  assert.equal(c.getWavSampleRate(new ArrayBuffer(10)), 0);
});

test("report has name, duration, sample rate and peak/average stats", () => {
  const html = run({}).buildReportHtml(info([], []));
  assert.match(html, /Whalesong Analysis Report/);
  assert.match(html, /whale &lt;1&gt;\.wav/);
  assert.ok(!html.includes("whale <1>"));
  assert.match(html, /6\.000 s/);
  assert.match(html, /22050 Hz/);
  assert.match(html, /<td>1<\/td><td>0\.7804<\/td><td>0\.2719<\/td>/);
  assert.match(html, /window\.print\(\)/);
  assert.ok(!html.includes("Notes"));
});

test("report lists notes and tags when there are some", () => {
  const html = run({}).buildReportHtml(info([{ time: 1.2, note: "high <tone>", tags: ["tone", "click"] }], []));
  assert.match(html, /<h2>Notes<\/h2>/);
  assert.match(html, /<td>1\.200<\/td><td>high &lt;tone&gt;<\/td><td>tone, click<\/td>/);
});

test("report shows images when given", () => {
  const html = run({}).buildReportHtml(info([], [{ title: "Spectrogram", src: "data:image/png;base64,AAA" }]));
  assert.match(html, /<img src="data:image\/png;base64,AAA" alt="Spectrogram">/);
});

test("report button turns on after a recording is shown", () => {
  const c = run({});
  assert.equal(c.button.disabled, true);
  c.showRecording();
  assert.equal(c.shown, 1);
  assert.equal(c.button.disabled, false);
});

test("report with no recording asks to load one and opens nothing", async () => {
  const alerts = [];
  let opened = 0;
  const c = run({ alert(m) { alerts.push(m); }, window: { open() { opened++; } } });
  await c.openReport();
  assert.equal(alerts.join(), "Load a recording first.");
  assert.equal(opened, 0);
});

test("report.js is wired in and does not reuse teammates' names", () => {
  const html = read("index.html");
  assert.match(html, /id="reportButton"/);
  assert.ok(html.indexOf('src="/assets/js/export.js"') < html.indexOf('src="/assets/js/report.js"'));
  const others = read("script.js") + read("visualizer.js") + read("search.js") + read("export.js") + read("dashboard.js") + read("zoom.js") + read("precise-time.js");
  const names = ["getWavSampleRate", "buildReportHtml", "addReportImage", "openReport", "showRecordingBeforeReport", "reportButton"];
  for (let i = 0; i < names.length; i++) {
    assert.ok(!others.includes(names[i]), names[i]);
  }
});


function readyReport() {
  const alerts = [], written = [];
  let closed = false;
  const c = run({alert: message => alerts.push(message), window: {open: () => ({
    document: {write: html => written.push(html), close() {}}, close() {closed = true;}
  })}});
  c.file = {name: 'first.wav', arrayBuffer: async () => wavHeader(8000, false)};
  c.buffer = {duration: 2, sampleRate: 8000, numberOfChannels: 1};
  c.getNotesRecordingName = () => 'account-and-content-key';
  c.checkNotesRecording = async key => assert.equal(key, 'account-and-content-key');
  c.loadAnnotations = key => {assert.equal(key, 'account-and-content-key');return [{time: 1, note: '<call>', tags: ['orca']}];};
  c.getResultRows = (name, buffer) => {assert.equal(name, 'first.wav');assert.equal(buffer, c.buffer);return [];};
  c.withWhiteBackground = () => ({toDataURL: () => 'data:image/png;base64,AAA'});
  c.button.width = 10;
  vm.runInContext('uploadedFiles = [file]; selectedIndex = 0; decodedBuffer = buffer;', c);
  return {c, alerts, written, closed: () => closed};
}

test('report includes only the selected account/content notes and escapes their text', async () => {
  const {c, written, closed} = readyReport();
  await c.openReport();
  assert.equal(closed(), false);
  assert.equal(written.length, 1);
  assert.match(written[0], /first.wav/);
  assert.match(written[0], /&lt;call&gt;/);
  assert.match(written[0], /ML detection results are not included/);
});

test('switching recordings while reading WAV bytes cancels the report', async () => {
  const {c, written, alerts, closed} = readyReport();
  let release;
  c.file.arrayBuffer = () => new Promise(resolve => release = resolve);
  const work = c.openReport();
  await new Promise(resolve => setImmediate(resolve));
  vm.runInContext('uploadedFiles = [{name: "second.wav"}]; decodedBuffer = {duration: 9};', c);
  release(wavHeader(8000, false));
  await work;
  assert.equal(written.length, 0);
  assert.equal(closed(), true);
  assert.match(alerts[0], /changed/);
});

test('account change or storage failure cancels rather than exporting another account notes', async () => {
  for (const failure of ['account', 'storage']) {
    const {c, written, alerts, closed} = readyReport();
    if (failure === 'account') c.checkNotesRecording = async () => {throw new Error('Account changed');};
    else c.loadAnnotations = () => {throw new Error('Storage unavailable');};
    await c.openReport();
    assert.equal(written.length, 0);
    assert.equal(closed(), true);
    assert.equal(alerts.length, 1);
  }
});

test('file read failure closes the popup and reports the error', async () => {
  const {c, written, alerts, closed} = readyReport();
  c.file.arrayBuffer = async () => {throw new Error('File read failed');};
  await c.openReport();
  assert.equal(written.length, 0);
  assert.equal(closed(), true);
  assert.match(alerts[0], /File read failed/);
});

test('local report without an available account explicitly omits notes', async () => {
  const {c, written} = readyReport();
  c.getNotesRecordingName = () => '';
  c.loadAnnotations = () => assert.fail('Must not load unscoped notes');
  await c.openReport();
  assert.match(written[0], /Notes were unavailable or not loaded/);
});
