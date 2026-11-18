import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source = name => readFileSync(new URL(`../UI/assets/js/${name}.js`, import.meta.url), 'utf8');

for (const status of [401, 403]) {
  test(`HTTP ${status} preserves selection and never retries a mutation`, async () => {
    const calls = [];
    const recording = {name: 'selected.wav'};
    const context = vm.createContext({selectedRecording: recording, fetch: async url => {
      calls.push(url);
      return url === '/api/csrf' ? {ok: true, json: async () => ({headerName: 'X-CSRF-TOKEN', token: 'token'})} :
        {ok: false, status};
    }});
    vm.runInContext(source('api'), context);
    await assert.rejects(vm.runInContext('analyzeRecording(1, 0)', context), /Sign in.*local recordings/);
    assert.equal(context.selectedRecording, recording);
    assert.deepEqual(calls, ['/api/csrf', '/api/songs/analyze/1?channel=0']);
  });
}

test('token failure prevents submission', async () => {
  const calls = [];
  const context = vm.createContext({fetch: async url => {calls.push(url); return {ok: false};}});
  vm.runInContext(source('api'), context);
  await assert.rejects(vm.runInContext('analyzeRecording(1, 0)', context), /security token/);
  assert.deepEqual(calls, ['/api/csrf']);
});

test('sign out and focus refresh account state without navigating or changing recordings', async () => {
  const status = {}, button = {addEventListener: (name, fn) => button.click = fn};
  const events = {}, calls = [];
  let signedIn = true;
  const recording = {name: 'local.wav'};
  const profile = {querySelector: () => ({addEventListener() {}})};
  const context = vm.createContext({selectedRecording: recording,
    document: {getElementById: id => id === 'accountStatus' ? status : id === 'user-profile' ? profile :
      id === 'logoutButton' ? button : {}, addEventListener() {}},
    Event, window: {addEventListener: (name, fn) => events[name] = fn, dispatchEvent() {}},
    fetch: async (url, options) => {
      calls.push({url, options});
      if (url === '/api/csrf') return {ok: true, json: async () => ({headerName: 'X-CSRF-TOKEN', token: 'fresh'})};
      if (url === '/logout') { signedIn = false; return {ok: true}; }
      return {ok: signedIn, status: signedIn ? 200 : 401, json: async () => ({username: '<member>'})};
    }});
  vm.runInContext(source('api') + '\n' + source('auth'), context);
  await events.focus();
  assert.equal(status.textContent, 'Signed in as <member>');
  await button.click();
  assert.match(status.textContent, /Local playback/);
  assert.equal(profile.hidden, true);
  assert.equal(context.selectedRecording, recording);
  assert.equal(calls.find(c => c.url === '/logout').options.headers['X-CSRF-TOKEN'], 'fresh');
});
