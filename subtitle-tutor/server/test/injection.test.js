'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const manifest = require('../../extension/manifest.json');
const { scriptInjection } = require('../../extension/lib/script-injection');

test('panel recovery uses the manifest content script entry and its dependencies in order', () => {
  const { js } = manifest.content_scripts.find((entry) => entry.js.includes('content.js'));
  const injection = scriptInjection(manifest, 'content.js', 42);
  assert.deepEqual(injection, { target: { tabId: 42, allFrames: true }, files: js });
  assert.ok(js.includes('lib/mark-key.js'));
  assert.equal(js.at(-1), 'content.js');
});

test('late YouTube injection loads the language and cue helpers before the MAIN-world script', () => {
  const injection = scriptInjection(manifest, 'yt_main.js', 42);
  assert.equal(injection.world, 'MAIN');
  assert.deepEqual(injection.files, ['lib/yt-lang.js', 'lib/cues.js', 'yt_main.js']);
});
