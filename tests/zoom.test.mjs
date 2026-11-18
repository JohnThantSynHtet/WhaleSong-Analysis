import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");

function run(context, before) {
  vm.createContext(context);
  if (before) vm.runInContext(before, context);
  vm.runInContext(read("zoom.js"), context);
  return context;
}

test("zoom window is centered and has the right size", () => {
  const c = run({});
  assert.deepEqual({ ...c.getZoomWindow(1000, 500, 2) }, { start: 250, end: 750 });
  assert.deepEqual({ ...c.getZoomWindow(1000, 500, 1) }, { start: 0, end: 1000 });
});

test("zoom window stays inside the recording", () => {
  const c = run({});
  assert.deepEqual({ ...c.getZoomWindow(1000, 10, 4) }, { start: 0, end: 250 });
  assert.deepEqual({ ...c.getZoomWindow(1000, 990, 4) }, { start: 750, end: 1000 });
});

test("zoomed amplitudes keep the biggest top and bottom per bucket", () => {
  const c = run({});
  const left = Float32Array.from([0.1, -0.2, 0.5, -0.9, 0.3, 0.0, 0.2, -0.1]);
  const right = Float32Array.from([0.6, 0, 0, 0, 0, 0, 0, -0.4]);
  const amps = c.getZoomedAmplitudes([left, right], 0, 8, 2);
  assert.equal(amps.length, 2);
  assert.ok(Math.abs(amps[0][0] - 0.6) < 1e-6);
  assert.ok(Math.abs(amps[0][1] + 0.9) < 1e-6);
  assert.ok(Math.abs(amps[1][0] - 0.3) < 1e-6);
  assert.ok(Math.abs(amps[1][1] + 0.4) < 1e-6);
});

test("zoom buttons double, halve and stop at 1x and 16x", () => {
  const el = { zoomLabel: { textContent: "" }, zoomInButton: { disabled: true, addEventListener() {} }, zoomOutButton: { disabled: true, addEventListener() {} } };
  const c = run({ document: { getElementById: id => el[id] } }, "var decodedBuffer = { length: 10 };");
  assert.equal(el.zoomLabel.textContent, "Zoom: 1x");
  assert.equal(el.zoomOutButton.disabled, true);
  assert.equal(el.zoomInButton.disabled, false);
  c.setZoom(32);
  assert.equal(el.zoomLabel.textContent, "Zoom: 16x");
  assert.equal(el.zoomInButton.disabled, true);
  c.setZoom(0.5);
  assert.equal(el.zoomLabel.textContent, "Zoom: 1x");
});

test("draw uses the old waveform at 1x and the zoomed one above 1x", () => {
  const c = run({}, "var old = 0; var analyzerReady = true; var decodedBuffer = {}; var audioElement = {}; function draw() { old++; }");
  vm.runInContext("var zoomed = 0; drawZoomedWaveform = function () { zoomed++; };", c);
  c.draw();
  assert.equal(c.old, 1);
  vm.runInContext("zoomLevel = 4;", c);
  c.draw();
  assert.equal(c.zoomed, 1);
  assert.equal(c.old, 1);
});

test("loading a new recording resets zoom to 1x", () => {
  const c = run({}, "var shown = 0; var decodedBuffer = null; function showRecording() { shown++; }");
  vm.runInContext("zoomLevel = 8;", c);
  c.showRecording();
  assert.equal(c.shown, 1);
  assert.equal(vm.runInContext("zoomLevel", c), 1);
});

test("zoom.js is wired in and does not reuse teammates' names", () => {
  const html = read("index.html");
  assert.match(html, /id="zoomInButton"/);
  assert.match(html, /src="\/assets\/js\/zoom.js"/);
  const others = read("script.js") + read("visualizer.js");
  for (const name of ["zoomLevel", "getZoomWindow", "getZoomedAmplitudes", "setZoom", "drawZoomedWaveform", "drawBeforeZoom", "showRecordingBeforeZoom"]) {
    assert.ok(!others.includes(name), name);
  }
  assert.ok(!read("zoom.js").includes("setInterval"));
});
