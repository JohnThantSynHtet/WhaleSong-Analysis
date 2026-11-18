import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");

function makePage() {
  const els = {};
  for (const id of ["stepCount", "stepTitle", "stepText", "backButton", "nextButton"]) {
    els[id] = { textContent: "", disabled: false, addEventListener(type, fn) { this.click = fn; } };
  }
  const c = { document: { getElementById: id => els[id] }, window: { location: { href: "tutorial.html" } } };
  vm.createContext(c);
  vm.runInContext(read("tutorial.js"), c);
  return { c, els };
}

test("tutorial starts on step 1 with Back turned off", () => {
  const { els } = makePage();
  assert.equal(els.stepCount.textContent, "Step 1 of 6");
  assert.equal(els.stepTitle.textContent, "Upload recordings");
  assert.equal(els.backButton.disabled, true);
  assert.equal(els.nextButton.textContent, "Next");
});

test("Next and Back move one step", () => {
  const { els } = makePage();
  els.nextButton.click();
  assert.equal(els.stepCount.textContent, "Step 2 of 6");
  assert.equal(els.backButton.disabled, false);
  els.backButton.click();
  assert.equal(els.stepCount.textContent, "Step 1 of 6");
});

test("last step says Finish and Finish goes back to the app", () => {
  const { c, els } = makePage();
  for (let i = 0; i < 5; i++) els.nextButton.click();
  assert.equal(els.stepCount.textContent, "Step 6 of 6");
  assert.equal(els.nextButton.textContent, "Finish");
  els.nextButton.click();
  assert.equal(c.window.location.href, "index.html");
});

test("showStep stays inside the steps", () => {
  const { c, els } = makePage();
  c.showStep(99);
  assert.equal(els.stepCount.textContent, "Step 6 of 6");
  c.showStep(-3);
  assert.equal(els.stepCount.textContent, "Step 1 of 6");
});

test("tutorial and index link to each other", () => {
  assert.match(read("index.html"), /href="\/?tutorial.html"/);
  assert.match(read("tutorial.html"), /href="\/?index.html"/);
  assert.match(read("tutorial.html"), /src="\/assets\/js\/tutorial.js"/);
});

test("tutorial.js uses no names from the other scripts", () => {
  const others = read("script.js") + read("visualizer.js");
  for (const name of ["tutorialSteps", "currentStep", "showStep", "nextStep"]) {
    assert.ok(!others.includes(name), name);
  }
});
