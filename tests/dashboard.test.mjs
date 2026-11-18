import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");

function run(context, before) {
  vm.createContext(context);
  if (before) vm.runInContext(before, context);
  vm.runInContext(read("dashboard.js"), context);
  return context;
}

test("saveRecordings stores the file names", () => {
  const store = {};
  const c = run({ localStorage: { setItem: (k, v) => { store[k] = v; } }, document: { getElementById: () => null } });
  c.saveRecordings([{ name: "a.wav" }, { name: "b.wav" }]);
  assert.deepEqual(JSON.parse(store.recordingNames), ["a.wav", "b.wav"]);
});

test("showDashboard shows the count and the list", () => {
  const el = { recordingCount: { textContent: "" }, dashboardList: { innerHTML: "" } };
  run({ localStorage: { getItem: () => JSON.stringify(["a.wav", "b.wav"]) }, document: { getElementById: id => el[id] } });
  assert.equal(el.recordingCount.textContent, 2);
  assert.equal(el.dashboardList.innerHTML, "<li>a.wav</li><li>b.wav</li>");
});

test("showDashboard shows zero when nothing was uploaded", () => {
  const el = { recordingCount: { textContent: "" }, dashboardList: { innerHTML: "x" } };
  run({ localStorage: { getItem: () => null }, document: { getElementById: id => el[id] } });
  assert.equal(el.recordingCount.textContent, 0);
  assert.equal(el.dashboardList.innerHTML, "");
});

test("showDashboard escapes file names", () => {
  const el = { recordingCount: { textContent: "" }, dashboardList: { innerHTML: "" } };
  run({ localStorage: { getItem: () => JSON.stringify(["<b>.wav"]) }, document: { getElementById: id => el[id] } });
  assert.equal(el.dashboardList.innerHTML, "<li>&lt;b&gt;.wav</li>");
});

test("only files that passed the WAV check are saved", () => {
  const store = {};
  const c = run({ localStorage: { setItem: (k, v) => { store[k] = v; } }, document: { getElementById: () => null } },
    "var shown = 0; var uploadedFiles = []; function renderFileList() { shown++; }");
  vm.runInContext("uploadedFiles = [{ name: 'good.wav' }];", c);
  c.renderFileList();
  assert.equal(c.shown, 1);
  assert.deepEqual(JSON.parse(store.recordingNames), ["good.wav"]);
});

test("dashboard.js does not listen to the raw file input", () => {
  assert.ok(!read("dashboard.js").includes("audioFileInput"));
});

test("dashboard.js has no timer", () => {
  assert.ok(!read("dashboard.js").includes("setInterval"));
});

test("dashboard.html and index.html are linked", () => {
  const html = read("dashboard.html");
  assert.match(html, /id="recordingCount"/);
  assert.match(html, /id="dashboardList"/);
  assert.match(html, /src="\/assets\/js\/dashboard.js"/);
  assert.match(html, /href="\/?index.html"/);
  const index = read("index.html");
  assert.match(index, /href="\/?dashboard.html"[^>]*>Dashboard</);
  assert.match(index, /src="\/assets\/js\/dashboard.js"/);
});


for (const saved of ["{broken", "null", "{}", "42"]) {
  test(`dashboard ignores invalid saved recording lists: ${saved}`, () => {
    const el = { recordingCount: { textContent: "" }, dashboardList: { innerHTML: "old" } };
    run({ localStorage: { getItem: () => saved }, document: { getElementById: id => el[id] } });
    assert.equal(el.recordingCount.textContent, 0);
    assert.equal(el.dashboardList.innerHTML, "");
  });
}

test("dashboard renders when storage access is denied", () => {
  const el = { recordingCount: { textContent: "" }, dashboardList: { innerHTML: "old" } };
  run({ get localStorage() { throw new Error("Access denied"); }, document: { getElementById: id => el[id] } });
  assert.equal(el.recordingCount.textContent, 0);
  assert.equal(el.dashboardList.innerHTML, "");
});
