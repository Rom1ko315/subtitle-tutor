const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: settle } = require('node:timers/promises');
const { resolve } = require('node:path');
const { createContext, Script } = require('node:vm');
const manifest = require('../../extension/manifest.json');

const entry = manifest.content_scripts.find(({ js }) => js.includes('yt_main.js'));
const bundle = entry.js.map((name) => {
  const filename = resolve(__dirname, '../../extension', name);
  return new Script(readFileSync(filename, 'utf8'), { filename });
});
const videoId = 'a1b2c3d4e5f';

function runPlayer(tracks, fetch) {
  const location = new URL('https://www.youtube.com/watch?v=' + videoId);
  const messages = [];
  const response = {
    videoDetails: { videoId, channelId: 'UC-example' },
    microformat: { playerMicroformatRenderer: { category: 'Education' } },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  };
  let onMessage;
  const window = {
    fetch,
    postMessage: (message) => messages.push(message),
    addEventListener: (_, listener) => { onMessage = listener; },
  };
  const context = createContext({
    window, location, URL, URLSearchParams, XMLHttpRequest: class {}, AbortSignal, clearTimeout, setTimeout,
    document: { getElementById: () => ({ getPlayerResponse: () => response }), addEventListener() {} },
  });
  for (const script of bundle) script.runInContext(context);
  return {
    location,
    request: (id) => onMessage({ source: window, data: { __subtitleTutor: 'yt-overlay-request', videoId: id, requestId: 'test-request' } }),
    replies: () => messages.filter((msg) => msg.__subtitleTutor === 'yt-overlay-transcript'),
  };
}

test('the overlay request replies for a mismatched video or a missing author track', () => {
  const player = runPlayer([{ languageCode: 'en', kind: 'asr' }, { languageCode: 'ru' }], assert.fail);
  player.request('wrong-video');
  player.request(videoId);
  const replies = player.replies();
  assert.deepEqual(replies.map((msg) => msg.error), ['video_changed', 'no_english_author_captions']);
  assert.deepEqual(replies.map((msg) => msg.videoId), ['wrong-video', videoId]);
  assert.ok(replies.every((msg) => msg.requestId === 'test-request' && msg.lines.length === 0));
});

test('the overlay request responds if navigation happens during timedtext fetch', async () => {
  let finish;
  const fetch = () => new Promise((resolve) => { finish = resolve; });
  const player = runPlayer([{ languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=' + videoId }], fetch);
  player.request(videoId);
  player.location.search = '?v=another';
  finish({ text: async () => JSON.stringify({ events: [{ segs: [{ utf8: 'Caption' }] }] }) });
  await settle();
  assert.equal(player.replies().length, 1);
  assert.equal(player.replies()[0].error, 'video_changed');
  assert.equal(player.replies()[0].lines.length, 0);
});
