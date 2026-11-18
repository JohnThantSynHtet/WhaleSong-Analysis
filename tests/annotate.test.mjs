import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {webcrypto} from "node:crypto";
import { readFileSync } from "node:fs";

function read(name) {
  return readFileSync(new URL("../UI/" + (name.endsWith(".js") ? "assets/js/" : name.endsWith(".css") ? "assets/css/" : "") + name, import.meta.url), "utf8");
}

function fakeElement() {
  return {
    hidden: false, disabled: false, value: "", textContent: "", children: [], clicks: [],
    addEventListener(type, handler) { this.clicks.push(handler); },
    appendChild(child) { this.children.push(child); }
  };
}

function fakePage() {
  const elements = {};
  const data = {};
  return {
    crypto: webcrypto,
    window: {addEventListener() {}},
    fetch: async () => ({ok: true, json: async () => ({username: 'member'})}),
    localStorage: {
      data: data,
      getItem(key) { return key in data ? data[key] : null; },
      setItem(key, value) { data[key] = String(value); }
    },
    document: {
      getElementById(id) {
        if (!elements[id]) elements[id] = fakeElement();
        return elements[id];
      },
      createElement() { return fakeElement(); }
    }
  };
}

const page = "var selectedIndex = -1; var uploadedFiles = []; var audioElement = null; var shown = 0;" +
  "function makeCsv(rows) { return 'rows\\n'; } function showRecording() { shown++; }" +
  "function formatPreciseTime(s) { return 'P' + s; }";

function run(c) {
  vm.createContext(c);
  vm.runInContext(page, c);
  vm.runInContext(read("annotate.js"), c);
  return c;
}

test("tags are split by commas, trimmed, lowercased and not repeated", () => {
  const c = run(fakePage());
  assert.equal(c.parseTags(" Humpback, song ,,SONG, click").join("|"), "humpback|song|click");
  assert.equal(c.parseTags("").length, 0);
});

test("notes are saved in localStorage under the supplied recording key", () => {
  const c = run(fakePage());
  c.addAnnotation("whale.wav", 2.5, "loud call", "humpback, call");
  const saved = JSON.parse(c.localStorage.data["whale.wav"]);
  assert.deepEqual(saved, [{ time: 2.5, note: "loud call", tags: ["humpback", "call"] }]);
  assert.equal(c.loadAnnotations("other.wav").length, 0);
});

test("notes stay sorted by time and can be deleted", () => {
  const c = run(fakePage());
  c.addAnnotation("a.wav", 4, "second", "");
  c.addAnnotation("a.wav", 1.23456, "first", "x");
  const notes = c.loadAnnotations("a.wav");
  assert.equal(notes[0].note, "first");
  assert.equal(notes[0].time, 1.235);
  c.deleteAnnotation("a.wav", 0);
  assert.equal(c.loadAnnotations("a.wav").length, 1);
  assert.equal(c.loadAnnotations("a.wav")[0].note, "second");
});

test("bad saved data is reported without overwriting it", () => {
  const c = fakePage();
  c.localStorage.data["bad.wav"] = "{not json";
  run(c);
  assert.throws(() => c.loadAnnotations("bad.wav"), /unreadable/);
});

test("the list shows notes with time and tags, and delete removes one", async () => {
  const c = run(fakePage());
  assert.equal(c.document.getElementById("addNoteButton").disabled, true);
  assert.equal(c.document.getElementById("noteList").hidden, true);
  vm.runInContext("uploadedFiles = [{ name: 'w.wav', arrayBuffer: async () => new Uint8Array([1,2]).buffer }]; selectedIndex = 0;", c);
  await c.showAnnotations();
  c.addAnnotation(c.getNotesRecordingName(), 1.5, "call", "humpback, song");
  await c.showAnnotations();
  const list = c.document.getElementById("noteList");
  assert.equal(c.document.getElementById("addNoteButton").disabled, false);
  assert.equal(c.document.getElementById("noNotes").hidden, true);
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[0].textContent, "P1.5  call  [humpback, song]");
  await list.children[0].children[2].clicks[0]();
  assert.equal(c.loadAnnotations(c.getNotesRecordingName()).length, 0);
  assert.equal(c.document.getElementById("noNotes").hidden, false);
});

test("clicking a note seeks the audio to its time", () => {
  const c = run(fakePage());
  vm.runInContext("audioElement = { currentTime: 0, duration: 10 }; var progressBar = { value: 0 }; var currentTimeDisplay = { textContent: '' }; var played = 0; var precise = 0;" +
    "function formatTime(s) { return 'T' + s; } function updateSpectrogramPlayhead() { played++; } function showPreciseTime() { precise++; }", c);
  c.seekToNote(3.25);
  assert.equal(c.audioElement.currentTime, 3.25);
  assert.equal(c.progressBar.value, 3.25);
  assert.equal(c.currentTimeDisplay.textContent, "T3.25");
  assert.equal(c.played, 1);
  assert.equal(c.precise, 1);
});

test("add note uses the current time and clears the boxes", async () => {
  const c = run(fakePage());
  vm.runInContext("uploadedFiles = [{ name: 'w.wav', arrayBuffer: async () => new Uint8Array([1,2]).buffer }]; selectedIndex = 0; audioElement = { currentTime: 2 };", c);
  await c.showAnnotations();
  c.document.getElementById("noteText").value = " big call ";
  c.document.getElementById("noteTags").value = "Humpback";
  await c.addNoteFromForm();
  assert.equal(c.localStorage.data[c.getNotesRecordingName()], '[{"time":2,"note":"big call","tags":["humpback"]}]');
  assert.equal(c.document.getElementById("noteText").value, "");
});

test("notes csv escapes quotes and joins tags", () => {
  const c = run(fakePage());
  const csv = c.makeNotesCsv([{ time: 1.5, note: 'a "big" one', tags: ["humpback", "song"] }]);
  assert.equal(csv, 'time_seconds,note,tags\n1.500,"a ""big"" one","humpback;song"\n');
});

test("results csv from export.js remains unchanged when notes exist", () => {
  const c = fakePage();
  vm.createContext(c);
  vm.runInContext("var selectedIndex = -1; var uploadedFiles = []; var audioElement = null; var decodedBuffer = null; function showRecording() {}", c);
  vm.runInContext(read("export.js"), c);
  const rows = [{ fileName: "w.wav", durationSeconds: "1.000", sampleRate: 8000, channels: 1, samples: 8000, channel: 1, peak: "0.5000", rms: "0.1000" }];
  const before = vm.runInContext("makeCsv", c)(rows);
  vm.runInContext(read("annotate.js"), c);
  assert.equal(vm.runInContext("makeCsv", c)(rows), before);
  c.addAnnotation("w.wav", 0.5, "call", "humpback");
  const after = vm.runInContext("makeCsv", c)(rows);
  assert.equal(after, before);
});

test("a new recording shows its own notes", () => {
  const c = run(fakePage());
  vm.runInContext("var listed = 0; showAnnotations = function () { listed++; };", c);
  c.showRecording();
  assert.equal(c.shown, 1);
  assert.equal(c.listed, 1);
});

test("annotate.js is wired in and does not clash with teammates' names", () => {
  const html = read("index.html");
  assert.match(html, /id="addNoteButton"/);
  assert.match(html, /id="noteList"/);
  assert.ok(html.indexOf('src="/assets/js/precise-time.js"') < html.indexOf('src="/assets/js/annotate.js"'));
  assert.ok(html.indexOf('src="/assets/js/export.js"') < html.indexOf('src="/assets/js/annotate.js"'));
  const others = read("script.js") + read("visualizer.js") + read("search.js") + read("export.js") + read("dashboard.js") + read("zoom.js") + read("precise-time.js");
  const names = ["parseTags", "loadAnnotations", "saveAnnotations", "addAnnotation", "deleteAnnotation", "getNotesRecordingName", "makeNoteItem", "showAnnotations", "seekToNote", "addNoteFromForm", "makeNotesCsv", "showRecordingBeforeNotes"];
  for (let i = 0; i < names.length; i++) {
    assert.ok(!others.includes(names[i]), names[i]);
  }
  assert.ok(!read("annotate.js").includes("innerHTML"));
});


async function select(c, value = 1) {
  c.file = {name: 'same.wav', arrayBuffer: async () => new Uint8Array([value]).buffer};
  vm.runInContext('uploadedFiles = [file]; selectedIndex = 0; audioElement = {currentTime: 1, duration: 10};', c);
  await c.showAnnotations();
  return c.getNotesRecordingName();
}

test('same filename with different bytes and different accounts have separate keys', async () => {
  const c = run(fakePage());
  const a = await select(c, 1);
  c.addAnnotation(a, 1, 'first', '');
  const b = await select(c, 2);
  assert.notEqual(a, b);
  assert.equal(c.loadAnnotations(b).length, 0);
  assert.equal(await select(c, 1), a);
  c.fetch = async () => ({ok: true, json: async () => ({username: 'other'})});
  const other = await select(c, 1);
  assert.notEqual(a, other);
  assert.equal(c.loadAnnotations(other).length, 0);
});

test('account change during add cannot copy a previous account draft', async () => {
  const c = run(fakePage());
  const a = await select(c);
  c.document.getElementById('noteText').value = 'private draft';
  c.fetch = async () => ({ok: true, json: async () => ({username: 'other'})});
  await c.addNoteFromForm();
  assert.equal(c.loadAnnotations(a).length, 0);
  assert.equal(c.loadAnnotations(c.getNotesRecordingName()).length, 0);
  assert.match(c.document.getElementById('notesStatus').textContent, /account or recording changed/);
});

test('out-of-order identity resolution does not restore an old recording', async () => {
  const c = run(fakePage());
  let release;
  c.oldFile = {name: 'same.wav', arrayBuffer: () => new Promise(resolve => release = resolve)};
  vm.runInContext('uploadedFiles = [oldFile]; selectedIndex = 0;', c);
  const pending = c.showAnnotations();
  await new Promise(resolve => setImmediate(resolve));
  const current = await select(c, 2);
  release(new Uint8Array([1]).buffer);
  await pending;
  assert.equal(c.getNotesRecordingName(), current);
});

test('malformed structures and unavailable storage disable notes without changing stored data', async () => {
  const c = run(fakePage());
  const key = await select(c);
  for (const value of ['null', '{}', '[{"time":1,"note":"x","tags":null}]', '[{"time":-1,"note":"x","tags":[]}]']) {
    c.localStorage.data[key] = value;
    await c.showAnnotations();
    assert.equal(c.document.getElementById('addNoteButton').disabled, true);
    assert.equal(c.localStorage.data[key], value);
  }
  c.localStorage.getItem = () => {throw new Error('blocked');};
  await c.showAnnotations();
  assert.match(c.document.getElementById('notesStatus').textContent, /storage is unavailable/);
});

test('storage write failure keeps the draft and existing notes', async () => {
  const c = run(fakePage());
  const key = await select(c);
  c.addAnnotation(key, 0, 'saved', '');
  c.localStorage.setItem = () => {throw new Error('quota');};
  c.document.getElementById('noteText').value = 'draft';
  await c.addNoteFromForm();
  assert.equal(c.document.getElementById('noteText').value, 'draft');
  assert.equal(c.loadAnnotations(key).length, 1);
  assert.match(c.document.getElementById('notesStatus').textContent, /No changes were saved/);
});

test('edit retains the timestamp and normalizes tags', async () => {
  const c = run(fakePage());
  const key = await select(c);
  c.addAnnotation(key, 2, 'old', '');
  const answers = ['edited', ' ORCA,orca, call '];
  c.prompt = () => answers.shift();
  const item = c.makeNoteItem(key, c.loadAnnotations(key)[0], 0);
  await item.children[1].clicks[0]();
  assert.equal(JSON.stringify(c.loadAnnotations(key)), '[{"time":2,"note":"edited","tags":["orca","call"]}]');
});

test('expired sessions block annotation writes and notes CSV neutralizes formulas', async () => {
  const c = run(fakePage());
  const key = await select(c);
  c.fetch = async () => ({ok: false, status: 401});
  c.document.getElementById('noteText').value = 'draft';
  await c.addNoteFromForm();
  assert.equal(c.loadAnnotations(key).length, 0);
  assert.match(c.document.getElementById('notesStatus').textContent, /Sign in/);
  assert.equal(c.notesCsvCell('=1+1'), '"\'=1+1"');
});

test('Review Notes keeps field IDs and actions with visible labels and one storage notice', async () => {
  const html = read('index.html');
  assert.match(html, /<h2>Manual Review Notes<\/h2>/);
  assert.match(html, /<label for="noteText">Observation/);
  assert.match(html, /<label for="noteTags">Tags \(optional\)/);
  assert.equal((html.match(/class="review-notes__storage"/g) || []).length, 1);
  assert.match(html, /id="addNoteButton"/); assert.match(html, /id="exportNotesButton"/);
  const c = run(fakePage()); await select(c);
  assert.equal(c.document.getElementById('notesStatus').textContent, '');
});
