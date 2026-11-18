import assert from "node:assert/strict";
import test from "node:test";
import { validateWavFile, validateWavFileResult, validateWavBatch } from "../UI/assets/js/audio/wav-validation.js";

const MAX_SIZE = 50 * 1024 * 1024;
const HEADER = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 65, 86, 69]);

function wav(name = "whale.wav") {
  return new File([HEADER], name);
}

// Simulate large files without allocating 50 MiB for every boundary test.
function fileLike(name, size, header = HEADER) {
  return {
    name,
    size,
    slice(start, end) {
      assert.equal(start, 0);
      assert.equal(end, 12);
      return new Blob([header]).slice(start, end);
    },
  };
}

for (const name of ["whale.wav", "whale.WAV"]) {
  test(`accepts ${name}`, async () => {
    assert.deepEqual(await validateWavFileResult(wav(name)), {
      name, size: 12, valid: true, code: null, message: null,
    });
  });
}

for (const [name, size, code] of [
  ["notes.txt", 12, "UNSUPPORTED_FILE_TYPE"],
  ["empty.wav", 0, "EMPTY_FILE"],
  ["large.wav", MAX_SIZE + 1, "FILE_TOO_LARGE"],
  ["empty.txt", 0, "UNSUPPORTED_FILE_TYPE"],
  ["large.txt", MAX_SIZE + 1, "UNSUPPORTED_FILE_TYPE"],
]) {
  test(`${name} returns ${code} before reading contents`, async () => {
    let reads = 0;
    const file = { name, size, slice() { reads++; throw new Error("Must not read"); } };
    const result = await validateWavFileResult(file);
    assert.equal(result.valid, false);
    assert.equal(result.code, code);
    assert.equal(typeof result.message, "string");
    assert.equal(reads, 0);
  });
}

test("accepts exactly 50 MiB and reads only the header", async () => {
  const result = await validateWavFileResult(fileLike("limit.wav", MAX_SIZE));
  assert.equal(result.valid, true);
  assert.equal(result.size, MAX_SIZE);
});

for (const [label, header] of [
  ["wrong RIFF", new Uint8Array([...HEADER].map((byte, i) => i === 0 ? 0 : byte))],
  ["wrong WAVE", new Uint8Array([...HEADER].map((byte, i) => i === 8 ? 0 : byte))],
  ["short header", HEADER.slice(0, 11)],
  ["renamed text", new TextEncoder().encode("not wav data")],
]) {
  test(`rejects ${label}`, async () => {
    const result = await validateWavFileResult(new File([header], "bad.wav"));
    assert.equal(result.valid, false);
    assert.equal(result.code, "INVALID_WAV_CONTENT");
  });
}

test("accepts a basic header without requiring fmt or data chunks", async () => {
  assert.equal((await validateWavFileResult(wav())).valid, true);
});

for (const mode of ["slice throws", "read rejects"]) {
  test(`${mode} returns FILE_READ_FAILED and the batch continues`, async () => {
    const broken = {
      name: "unreadable.wav", size: 12,
      slice() {
        if (mode === "slice throws") throw new Error("Unavailable");
        return { arrayBuffer: async () => { throw new Error("Unavailable"); } };
      },
    };
    const batch = await validateWavBatch([broken, wav()]);
    assert.equal(batch.results[0].code, "FILE_READ_FAILED");
    assert.equal(batch.results[1].valid, true);
    assert.equal(batch.validCount, 1);
    assert.equal(batch.invalidCount, 1);
  });
}

test("multiple valid files preserve order and have correct counts", async () => {
  const batch = await validateWavBatch([wav("b.wav"), wav("a.wav")]);
  assert.deepEqual(batch.results.map(result => [result.index, result.name]), [[0, "b.wav"], [1, "a.wav"]]);
  assert.ok(batch.results.every(result => result.valid && result.code === null && result.message === null));
  assert.equal(batch.validCount, 2);
  assert.equal(batch.invalidCount, 0);
});

test("mixed files continue after an invalid middle entry", async () => {
  const batch = await validateWavBatch([wav("first.wav"), new File(["text"], "notes.txt"), wav("last.wav")]);
  assert.deepEqual(batch.results.map(result => result.code), [null, "UNSUPPORTED_FILE_TYPE", null]);
  assert.deepEqual(batch.results.map(result => result.index), [0, 1, 2]);
  assert.equal(batch.results[2].name, "last.wav");
  assert.equal(batch.validCount, 2);
  assert.equal(batch.invalidCount, 1);
});

test("duplicate filenames remain separate results", async () => {
  const batch = await validateWavBatch([wav("same.wav"), new File(["bad"], "same.wav")]);
  assert.equal(batch.results.length, 2);
  assert.deepEqual(batch.results.map(result => [result.index, result.valid]), [[0, true], [1, false]]);
});

test("empty batch returns zero results and counts", async () => {
  assert.deepEqual(await validateWavBatch([]), { results: [], validCount: 0, invalidCount: 0 });
});

test("all invalid files return the correct counts", async () => {
  const batch = await validateWavBatch([new File([], "empty.wav"), new File(["text"], "notes.txt")]);
  assert.equal(batch.validCount, 0);
  assert.equal(batch.invalidCount, 2);
});

test("accepts a custom iterable and a FileList-like collection", async () => {
  const first = wav("first.wav");
  const second = wav("second.wav");
  const iterable = { *[Symbol.iterator]() { yield first; yield second; } };
  const fileList = { 0: first, 1: second, length: 2, item(index) { return this[index]; } };
  for (const input of [iterable, fileList]) {
    const batch = await validateWavBatch(input);
    assert.deepEqual(batch.results.map(result => result.name), [first.name, second.name]);
  }
});

test("snapshots the collection before asynchronous validation", async () => {
  const files = [wav("original.wav"), wav("second.wav")];
  const pending = validateWavBatch(files);
  files.splice(0, files.length, wav("replacement.wav"));
  const batch = await pending;
  assert.deepEqual(batch.results.map(result => result.name), ["original.wav", "second.wav"]);
});

test("does not mutate input files or the collection and returns plain data", async () => {
  const first = Object.freeze(fileLike("whale.wav", 12));
  const input = Object.freeze([first]);
  const batch = await validateWavBatch(input);
  assert.equal(input[0], first);
  assert.equal(first.name, "whale.wav");
  assert.deepEqual(JSON.parse(JSON.stringify(batch)), batch);
});

test("legacy validator remains synchronous with identical messages and metadata-only behavior", () => {
  assert.equal(validateWavFile({ name: "whale.wav", size: 12 }), null);
  assert.equal(validateWavFile({ name: "whale.WAV", size: 12 }), null);
  assert.equal(validateWavFile({ name: "limit.wav", size: MAX_SIZE }), null);
  assert.equal(validateWavFile(new File(["invalid content"], "bad.wav")), null);
  assert.equal(validateWavFile({ name: "notes.txt", size: 0 }), "Unsupported file type. Please select a .wav file.");
  assert.equal(validateWavFile({ name: "empty.wav", size: 0 }), "The selected WAV file is empty. Please choose a non-empty recording.");
  assert.equal(validateWavFile({ name: "large.wav", size: MAX_SIZE + 1 }), "The selected WAV file is larger than 50 MB. Please choose a file that is 50 MB or smaller.");
});
