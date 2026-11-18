import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source = name => readFileSync(new URL(`../UI/assets/js/${name}.js`, import.meta.url), 'utf8');
const fixture = name => JSON.parse(readFileSync(new URL(`../src/test/resources/ml/${name}.json`, import.meta.url)));
class Element {
  constructor(name = '') { this.dataset = {analysis: name}; this.children = []; this.listeners = {}; this.style = {}; }
  querySelectorAll() { return this.children; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  appendChild(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  setAttribute(name, value) { this[name] = value; }
}
function setup(request = async () => fixture('orca'), upload = async () => ({id: 1})) {
  const root = new Element();
  root.children = ['status','recording','channel','analyze','message','results','total','rows','species','empty','table'].map(n => new Element(n));
  const frames = new Map();
  let nextFrame = 0;
  const context = vm.createContext({document: {createElement: () => new Element()}, Event,
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); }});
  vm.runInContext(source('analysis'), context);
  const panel = new (vm.runInContext('WhaleAnalysis', context))(root, request, upload);
  panel.frames = frames;
  return panel;
}
const file = () => ({name: '<img>.WAV'});
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve}; };

class AudioStub extends EventTarget {
  duration = 20;
  currentTime = 0;
  paused = true;
  play() { this.paused = false; this.dispatchEvent(new Event('playing')); return Promise.resolve(); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}

function candidates() {
  const data = fixture('orca');
  const event = {...data.detections[0], start_seconds: 2, end_seconds: 5};
  data.detections = [event, {...event, start_seconds: 3, end_seconds: 6}];
  data.other_detections = [{...event, class_id: 'Mn', start_seconds: 4, end_seconds: 7}];
  return data;
}

test('combined candidates retain labels, counts and filters without changing results', async () => {
  const panel = setup(async () => candidates()), overlay = new Element(), audio = new AudioStub();
  panel.select(file(), 1, audio, overlay); await panel.analyze();
  assert.equal(panel.ui.total.textContent, '3 of 3 candidates');
  assert.equal(panel.ui.rows.children[2].children[0].textContent, 'Humpback Whale');
  assert.equal(overlay.children.length, 3);
  const before = JSON.stringify(panel.selected.results.get(0));
  panel.ui.rows.children[0].children[3].children[1].listeners.click();
  panel.ui.species.value = 'Mn'; panel.ui.species.listeners.change();
  assert.equal(audio.paused, true); assert.equal(panel.chosenEvent, null);
  assert.equal(panel.ui.total.textContent, '1 of 3 candidates');
  assert.equal(panel.ui.rows.children.length, 1); assert.equal(overlay.children.length, 1);
  assert.equal(panel.ui.rows.children[0].children[0].textContent, 'Humpback Whale');
  assert.equal(JSON.stringify(panel.selected.results.get(0)), before);
  panel.ui.species.value = 'Bm'; panel.ui.species.listeners.change();
  assert.equal(panel.ui.total.textContent, '0 of 3 candidates');
  assert.equal(panel.ui.empty.hidden, false); assert.equal(panel.ui.table.hidden, true);
  assert.match(panel.ui.empty.textContent, /filter/); assert.equal(overlay.children.length, 0);
  panel.select(file(), 1, audio, overlay);
  assert.equal(panel.filter, 'all'); assert.equal(panel.chosenEvent, null);
});

test('seek, interval playback, single selected highlight, and cleanup share the selected audio', async () => {
  const panel = setup(async () => candidates());
  const audio = new AudioStub(), overlay = new Element();
  panel.select(file(), 1, audio, overlay); await panel.analyze();
  const actions = panel.ui.rows.children[0].children[3].children;
  actions[0].listeners.click();
  assert.equal(audio.currentTime, 2); assert.equal(audio.paused, true);
  actions[1].listeners.click();
  assert.equal(audio.paused, false); assert.equal(panel.frames.size, 1);
  audio.currentTime = 3.5; audio.dispatchEvent(new Event('timeupdate'));
  assert.equal(overlay.children[0].dataset.active, 'true');
  assert.equal(overlay.children[1].dataset.active, 'false');
  assert.equal(overlay.children.filter(b => b.dataset.selected === 'true').length, 1);
  audio.currentTime = 5.2; audio.dispatchEvent(new Event('timeupdate'));
  assert.equal(audio.paused, true); assert.equal(audio.currentTime, 5);
  assert.equal(panel.frames.size, 0);
  actions[1].listeners.click();
  const replacement = new AudioStub();
  panel.select(file(), 1, replacement, overlay);
  assert.equal(audio.paused, true); assert.equal(overlay.children.length, 0);
  actions[1].listeners.click();
  assert.equal(replacement.currentTime, 0); assert.equal(replacement.paused, true);
  assert.equal(panel.frames.size, 0);
});

test('stale playback rejection cannot cancel a newer interval', async () => {
  const panel = setup(async () => candidates());
  const audio = new AudioStub();
  let reject;
  audio.play = () => new Promise((resolve, fail) => { reject = fail; });
  panel.select(file(), 1, audio, new Element()); await panel.analyze();
  panel.ui.rows.children[0].children[3].children[1].listeners.click();
  const oldReject = reject;
  panel.ui.rows.children[1].children[3].children[1].listeners.click();
  oldReject(new Error('stale')); await Promise.resolve();
  assert.equal(panel.interval.end, 6);
});

test('channel switch and failed analysis clear interval controls and overlays', async () => {
  const panel = setup(async () => candidates());
  const audio = new AudioStub(), overlay = new Element();
  const recording = file();
  panel.select(recording, 2, audio, overlay); await panel.analyze();
  panel.ui.rows.children[0].children[3].children[1].listeners.click();
  panel.ui.channel.value = '1'; panel.ui.channel.listeners.change();
  assert.equal(audio.paused, true); assert.equal(overlay.children.length, 0);
  panel.ui.channel.value = '0'; panel.ui.channel.listeners.change();
  panel.request = async () => { throw new Error('failed'); }; await panel.analyze();
  assert.equal(overlay.children.length, 0); assert.equal(panel.ui.results.hidden, true);
});

for (const mutate of [r => r.other_detections[0].selected_channel = 99,
  r => r.other_detections[0].class_id = '<script>', r => r.other_detections[0].max_score = NaN]) {
  test('invalid secondary candidates never become interactive controls', async () => {
    const panel = setup(async () => { const r = candidates(); mutate(r); return r; });
    const overlay = new Element(); panel.select(file(), 1, new AudioStub(), overlay);
    await panel.analyze(); assert.equal(panel.root.dataset.state, 'failed');
    assert.equal(overlay.children.length, 0);
  });
}

for (const [name, id, orca, blue] of [['orca',1,'1','0'], ['blue',2,'0','7'], ['complete',42,'0','0']]) {
  test(`actual ${name} fixture renders correctly and uploads only once`, async () => {
    let uploads = 0;
    const recording = file();
    const panel = setup(async (requested, channel) => {
      assert.equal(requested, id); assert.equal(channel, 0);
      const data = fixture(name); data.detections.reverse(); return data;
    }, async actual => { assert.equal(actual, recording); uploads++; return {id}; });
    panel.select(recording, 1); await panel.analyze(); await panel.analyze();
    assert.equal(uploads, 1); assert.equal(panel.root.dataset.state, 'success');
    const expected = fixture(name).detections.length + fixture(name).other_detections.length;
    assert.equal(panel.ui.total.textContent, `${expected} of ${expected} candidates`);
    assert.equal(panel.ui.recording.textContent, '<img>.WAV');
    const events = panel.selected.results.get(0).events;
    assert.deepEqual(events.map(e => e.start_seconds), events.map(e => e.start_seconds).sort((a,b) => a-b));
    if (!expected) assert.match(panel.ui.empty.textContent, /does not establish absence/);
  });
}
test('duplicate names, selection during upload, and late results keep separate identities', async () => {
  const pendingUpload = deferred(), pendingAnalysis = deferred();
  let uploads = 0, requests = 0;
  const panel = setup(async id => { requests++; assert.equal(id, 1); return pendingAnalysis.promise; },
    () => {uploads++; return pendingUpload.promise;});
  const a = file(), b = file();
  panel.select(a, 2); const work = panel.analyze();
  panel.select(b, 1); await panel.analyze();
  assert.equal(uploads, 1); assert.equal(panel.ui.analyze.disabled, true);
  pendingUpload.resolve({id: 1}); await Promise.resolve(); await Promise.resolve();
  assert.equal(requests, 1); assert.equal(panel.selected.id, null);
  pendingAnalysis.resolve(fixture('orca')); await work;
  assert.equal(panel.ui.results.hidden, true);
  panel.select(a, 2); assert.equal(panel.ui.rows.children[0].children[0].textContent, 'Orca');
  assert.equal(panel.selected.id, 1); assert.equal(panel.ui.results.hidden, false);
});
test('channel results remain separate when the channel changes during inference', async () => {
  const pending = deferred();
  const panel = setup(async (id, channel) => {assert.equal(channel, 1); return pending.promise;});
  panel.select(file(), 2); assert.equal(panel.ui.channel.children.length, 2);
  panel.ui.channel.value = '1'; panel.ui.channel.listeners.change();
  const work = panel.analyze();
  panel.ui.channel.value = '0'; panel.ui.channel.listeners.change();
  const data = fixture('orca');
  data.predictions.forEach(r => r.audio.selected_channel = 1);
  data.detections.forEach(e => e.selected_channel = 1);
  pending.resolve(data); await work;
  assert.equal(panel.ui.results.hidden, true);
  panel.ui.channel.value = '1'; panel.ui.channel.listeners.change();
  assert.equal(panel.ui.results.hidden, false);
});
for (const mutate of [r => r.complete = false, r => r.recording_id = '999',
  r => r.prediction_run.inference.complete = false, r => r.detections[0].max_score = NaN,
  r => r.predictions[0].audio.selected_channel = 1]) {
  test(`invalid response is failure, never empty success: ${mutate}`, async () => {
    const panel = setup(async () => {const data = fixture('orca'); mutate(data); return data;});
    panel.select(file(), 1); await panel.analyze();
    assert.equal(panel.root.dataset.state, 'failed'); assert.equal(panel.ui.results.hidden, true);
  });
}
test('upload failure never starts inference and allows explicit retry', async () => {
  let calls = 0;
  const panel = setup(async () => {calls++;}, async () => {throw new Error('<offline>');});
  panel.select(file(), 1); await panel.analyze();
  assert.equal(calls, 0); assert.equal(panel.ui.message.textContent, '<offline>');
  assert.equal(panel.ui.analyze.disabled, false); assert.equal(panel.selected.id, null);
  panel.upload = async () => ({id: 'not-an-id'}); await panel.analyze();
  assert.equal(calls, 0); assert.equal(panel.root.dataset.state, 'failed');
});
test('analysis failure retains the uploaded ID without displaying cached success', async () => {
  let uploads = 0;
  const panel = setup(undefined, async () => {uploads++; return {id: 1};});
  panel.select(file(), 1); await panel.analyze();
  panel.request = async () => {throw new Error('ML unavailable');}; await panel.analyze();
  assert.equal(uploads, 1); assert.equal(panel.ui.results.hidden, true);
  assert.equal(panel.root.dataset.state, 'failed');
});
test('API sends original bytes as multipart and analyzes by ID without another upload', async () => {
  const calls = [];
  const context = vm.createContext({FormData, fetch: async (url, options) => {
    if (url === '/api/csrf') return {ok: true, json: async () => ({headerName: 'X-CSRF-TOKEN', token: 'token'})};
    calls.push({url, options}); return {ok: true, json: async () => ({id: 7})};
  }});
  vm.runInContext(source('api'), context);
  context.file = new File(['original bytes'], 'Whale.WAV');
  await vm.runInContext('uploadRecording(file)', context);
  await vm.runInContext('analyzeRecording(7, 1)', context);
  const submitted = calls[0].options.body.get('file');
  assert.equal(calls[0].url, '/api/songs/upload');
  assert.equal(submitted.name, 'Whale.wav'); assert.equal(await submitted.text(), 'original bytes');
  assert.equal(context.file.name, 'Whale.WAV');
  assert.equal(calls[1].url, '/api/songs/analyze/7?channel=1');
  assert.equal(calls[1].options.body, undefined);
  assert.equal(calls[0].options.headers['X-CSRF-TOKEN'], 'token');
  assert.equal(calls[1].options.headers['X-CSRF-TOKEN'], 'token');
});
for (const status of [404,413,422,500,502,503,504]) {
  test(`HTTP ${status} produces a readable analysis error`, async () => {
    const context = vm.createContext({fetch: async url => url === '/api/csrf' ?
      {ok: true, json: async () => ({headerName: 'X-CSRF-TOKEN', token: 'token'})} :
      {ok: false, status, json: async () => ({})}});
    vm.runInContext(source('api'), context);
    await assert.rejects(vm.runInContext('analyzeRecording(1, 0)', context), /\w/);
  });
}

test('intervals clip to recording duration and seeking before the start cancels the bound', async () => {
  const panel = setup(async () => candidates());
  const audio = new AudioStub(), overlay = new Element();
  audio.duration = 4;
  panel.select(file(), 1, audio, overlay); await panel.analyze();
  assert.equal(overlay.children[0].style.width, '50%');
  panel.ui.rows.children[0].children[3].children[1].listeners.click();
  assert.equal(panel.interval.end, 4);
  audio.currentTime = 1; audio.dispatchEvent(new Event('seeked'));
  assert.equal(panel.interval, null);
  panel.ui.rows.children[0].children[3].children[1].listeners.click();
  audio.currentTime = 4; audio.dispatchEvent(new Event('timeupdate'));
  assert.equal(audio.paused, true); assert.equal(panel.frames.size, 0);
});

test('empty results leave no interactive intervals or playback loop', async () => {
  const data = candidates(); data.detections = []; data.other_detections = [];
  const panel = setup(async () => data), audio = new AudioStub(), overlay = new Element();
  panel.select(file(), 1, audio, overlay); await panel.analyze(); await audio.play();
  assert.equal(overlay.children.length, 0); assert.equal(panel.frames.size, 0);
  assert.equal(panel.ui.empty.hidden, false);
  assert.match(panel.ui.empty.textContent, /does not establish absence/);
});

test('selecting overlapping candidates replaces the selection without changing scores', async () => {
  const panel = setup(async () => candidates()), overlay = new Element();
  panel.select(file(), 1, new AudioStub(), overlay); await panel.analyze();
  overlay.children[0].listeners.click(); overlay.children[1].listeners.click();
  assert.equal(overlay.children[0].dataset.selected, 'false');
  assert.equal(overlay.children[1].dataset.selected, 'true');
  assert.equal(overlay.children[1].children[0].textContent, 'Orca\n1.00');
  assert.notEqual(overlay.children[0].children[0].style.top, overlay.children[1].children[0].style.top);
  assert.equal(overlay.children.filter(b => b.dataset.selected === 'true').length, 1);
  assert.equal(panel.ui.rows.children[1].dataset.selected, 'true');
  panel.ui.channel.value = '1'; panel.ui.channel.listeners.change();
  assert.equal(panel.chosenEvent, null); assert.equal(overlay.children.length, 0);
});

test('audio guidance is always visible and keeps uncertainty and manual review visible', () => {
  const html = readFileSync(new URL('../UI/index.html', import.meta.url), 'utf8');
  assert.match(html, /Multi-Species Detection/);
  assert.doesNotMatch(html, /<details class="whale-analysis__guidance">/);
  assert.match(html, /About AI detection/);
  assert.match(html, /24 kHz/); assert.match(html, /WhaleSong analyzes audio after resampling to 24 kHz\. Low-bandwidth, noisy, or heavily processed recordings may reduce detection quality\. Scores are not calibrated probabilities, and no detections do not prove absence\./);
  assert.match(html, /All candidates are unverified/); assert.match(html, /confirmed, rejected, or review/);
  assert.doesNotMatch(html, /data-analysis="otherDetails"/);
});

test('short interval boundaries retain their time scale when selected', async () => {
  const data = candidates();
  data.detections[0].start_seconds = 9;
  data.detections[0].end_seconds = 9.005;
  const panel = setup(async () => data), overlay = new Element(), audio = new AudioStub();
  audio.duration = 23;
  panel.select(file(), 1, audio, overlay); await panel.analyze();
  const band = overlay.children[2];
  const left = parseFloat(band.style.left), width = parseFloat(band.style.width);
  assert.ok(Math.abs(left - 9 / 23 * 100) < 1e-10);
  assert.ok(Math.abs(left + width - 9.005 / 23 * 100) < 1e-10);
  band.listeners.click();
  assert.equal(parseFloat(band.style.width), width);
  assert.equal(band.dataset.selected, 'true');
  const css = readFileSync(new URL('../UI/assets/css/styles.css', import.meta.url), 'utf8');
  const style = css.match(/\.detection-overlay \.detection-band \{([^}]+)\}/)[1];
  assert.match(style, /min-width: 0;/);
  assert.match(style, /border: 0;/);
  assert.match(style, /outline: 1px dashed/);
});
