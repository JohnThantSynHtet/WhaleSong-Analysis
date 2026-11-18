import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const code = readFileSync(new URL("../UI/assets/js/search.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../UI/index.html", import.meta.url), "utf8");

function load(document) {
  const context = { document };
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

test("filterRecordings matches part of a name", () => {
  const c = load({ getElementById: () => null });
  assert.deepEqual(c.filterRecordings(["humpback.wav", "orca.wav"], "hump"), ["humpback.wav"]);
});

test("filterRecordings ignores case and spaces around the text", () => {
  const c = load({ getElementById: () => null });
  assert.deepEqual(c.filterRecordings(["Orca.WAV"], "  orca "), ["Orca.WAV"]);
});

test("filterRecordings returns everything for empty text and nothing for no match", () => {
  const c = load({ getElementById: () => null });
  assert.deepEqual(c.filterRecordings(["a.wav", "b.wav"], ""), ["a.wav", "b.wav"]);
  assert.deepEqual(c.filterRecordings(["a.wav"], "zzz"), []);
});

test("typing in the search box hides names that do not match", () => {
  let listener;
  const box = { value: "", addEventListener: (type, fn) => (listener = fn) };
  const items = [{ textContent: "humpback.wav", hidden: false }, { textContent: "orca.wav", hidden: false }];
  load({ getElementById: () => box, querySelectorAll: () => items });
  box.value = "orca";
  listener();
  assert.equal(items[0].hidden, true);
  assert.equal(items[1].hidden, false);
});

test("index.html has the search box and loads search.js", () => {
  assert.ok(html.includes('id="searchBox"'));
  assert.ok(html.includes('src="/assets/js/search.js"'));
});

test("filter stays on after the list is rebuilt", () => {
  const items = [{ textContent: "whale.wav", hidden: false }, { textContent: "boat.wav", hidden: false }];
  const box = { value: "whale", addEventListener() {} };
  const ctx = { document: { getElementById: () => box, querySelectorAll: () => items } };
  vm.createContext(ctx);
  vm.runInContext("var built = 0; function renderFileList() { built++; }", ctx);
  vm.runInContext(readFileSync(new URL("../UI/assets/js/search.js", import.meta.url), "utf8"), ctx);
  ctx.renderFileList();
  assert.equal(ctx.built, 1);
  assert.equal(items[0].hidden, false);
  assert.equal(items[1].hidden, true);
});
