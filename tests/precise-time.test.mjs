import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");

function run(context, before) {
  vm.createContext(context);
  if (before) vm.runInContext(before, context);
  vm.runInContext(read("precise-time.js"), context);
  return context;
}

test("formatPreciseTime shows mm:ss.mmm", () => {
  const f = run({ document: { getElementById: () => null } }).formatPreciseTime;
  assert.equal(f(0), "00:00.000");
  assert.equal(f(1.5), "00:01.500");
  assert.equal(f(65.123), "01:05.123");
  assert.equal(f(0.007), "00:00.007");
});

test("showPreciseTime updates the label from the audio", () => {
  const label = { textContent: "", addEventListener() {} };
  const c = run({ document: { getElementById: () => label } });
  vm.runInContext("var audioElement = { currentTime: 2.25 };", c);
  c.showPreciseTime();
  assert.equal(label.textContent, "00:02.250");
});

test("showPreciseTime does nothing with no recording", () => {
  const label = { textContent: "x", addEventListener() {} };
  const c = run({ document: { getElementById: () => label } });
  vm.runInContext("var audioElement = null;", c);
  c.showPreciseTime();
  assert.equal(label.textContent, "x");
});

test("progress bar step is set to 0.001", () => {
  const bar = { step: "0.01" };
  run({ document: { getElementById: id => (id === "progressBar" ? bar : null) } });
  assert.equal(bar.step, "0.001");
});

test("new recordings update the label on timeupdate, seeked and pause", () => {
  const label = { textContent: "" };
  const events = {};
  const audio = { currentTime: 0, addEventListener: (type, fn) => { events[type] = fn; } };
  const c = run({ document: { getElementById: id => (id === "preciseTime" ? label : null) } },
    "var audioElement = null; var shown = 0; function showRecording(file, audio) { shown++; audioElement = audio; }");
  c.showRecording("f", audio);
  assert.equal(c.shown, 1);
  assert.deepEqual(Object.keys(events).sort(), ["pause", "play", "seeked", "timeupdate"]);
  audio.currentTime = 3.004;
  events.timeupdate();
  assert.equal(label.textContent, "00:03.004");
  audio.currentTime = 0;
  events.pause();
  assert.equal(label.textContent, "00:00.000");
});

test("precise-time.js has no timer and is wired into index.html", () => {
  assert.ok(!read("precise-time.js").includes("setInterval"));
  const html = read("index.html");
  assert.match(html, /id="preciseTime"/);
  assert.match(html, /src="\/assets\/js\/precise-time.js"/);
});

test("precise-time.js does not reuse names from script.js", () => {
  const script = read("script.js");
  for (const name of ["formatPreciseTime", "showPreciseTime", "seekBar", "watchAudio", "keepShowingTime", "nudgeTime", "backTenMs", "forwardTenMs", "showRecordingBeforeTime"]) {
    assert.ok(!script.includes(name), name);
  }
});

test("nudge moves 10 ms and stays inside the recording", () => {
  const label = { textContent: "" };
  const c = run({ document: { getElementById: id => (id === "preciseTime" ? label : null) } },
    "var audioElement = { currentTime: 1, duration: 2 };");
  c.nudgeTime(0.01);
  assert.equal(label.textContent, "00:01.010");
  c.nudgeTime(-5);
  assert.equal(label.textContent, "00:00.000");
  c.nudgeTime(5);
  assert.equal(label.textContent, "00:02.000");
});

test("while playing the time keeps updating every frame, and stops when paused", () => {
  const label = { textContent: "" };
  let frames = 0;
  const c = run({ requestAnimationFrame: () => ++frames, cancelAnimationFrame() {}, document: { getElementById: id => (id === "preciseTime" ? label : null) } },
    "var audioElement = { currentTime: 0.5, paused: false };");
  c.keepShowingTime();
  assert.equal(frames, 1);
  vm.runInContext("audioElement.paused = true;", c);
  c.keepShowingTime();
  assert.equal(frames, 1);
  assert.equal(label.textContent, "00:00.500");
});


test("rapid playback restarts keep one animation loop across recording changes", () => {
  const pending = new Map();
  let nextId = 0;
  const label = { textContent: "" };
  const c = run({
    requestAnimationFrame: fn => { pending.set(++nextId, fn); return nextId; },
    cancelAnimationFrame: id => pending.delete(id),
    document: { getElementById: id => id === "preciseTime" ? label : null }
  }, "var audioElement = { currentTime: 1, paused: false };");
  c.keepShowingTime();
  vm.runInContext("audioElement.paused = true; audioElement.paused = false;", c);
  c.keepShowingTime();
  assert.equal(pending.size, 1);
  vm.runInContext("audioElement = { currentTime: 2, paused: false };", c);
  c.keepShowingTime();
  assert.equal(pending.size, 1);
  const tick = () => {
    const [id, callback] = pending.entries().next().value;
    pending.delete(id);
    callback();
  };
  tick();
  assert.equal(pending.size, 1);
  assert.equal(label.textContent, "00:02.000");
  vm.runInContext("audioElement.paused = true;", c);
  tick();
  assert.equal(pending.size, 0);
});
