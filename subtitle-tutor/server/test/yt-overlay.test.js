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

function runPlayer(tracks, fetch, defaultAudioLanguage) {
  const location = new URL('https://www.youtube.com/watch?v=' + videoId);
  const messages = [];
  const response = {
    videoDetails: { videoId, channelId: 'UC-example', defaultAudioLanguage },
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
    document: {
      getElementById: () => ({
        getPlayerResponse: () => response,
        getAudioTrack: () => defaultAudioLanguage && { id: defaultAudioLanguage + '.1' },
      }),
      addEventListener() {},
    },
  });
  for (const script of bundle) script.runInContext(context);
  return {
    location,
    request: (id, type = 'overlay') => onMessage({
      source: window, data: { __subtitleTutor: 'yt-' + type + '-request', videoId: id, requestId: 'test-request' },
    }),
    replies: (type = 'overlay') => messages.filter((msg) => msg.__subtitleTutor === 'yt-' + type + '-transcript'),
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

for (const [spoken, text] of [['en', 'The ferry left.'], ['ru', 'Паром ушёл.']]) {
  test(`${spoken}: translation requests prefer a manual track for the audio language`, async () => {
    const calls = [];
    const track = (languageCode, kind) => ({
      languageCode, kind, baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${languageCode}&kind=${kind}`,
    });
    const tracks = [track('en', 'asr'), track('ru', 'asr'), track('en', 'manual'), track('ru', 'manual')];
    const player = runPlayer(tracks, async (url) => {
      calls.push(url);
      return { text: async () => JSON.stringify({ events: [{ segs: [{ utf8: text }] }] }) };
    }, spoken);
    player.request(videoId, 'translation');
    await settle();
    assert.deepEqual(calls, [tracks.find((item) => item.languageCode === spoken && item.kind === 'manual').baseUrl + '&fmt=json3']);
    const [reply] = player.replies('translation');
    assert.equal(reply.lang, spoken);
    assert.equal(reply.kind, 'manual');
    assert.equal(reply.requestId, 'test-request');
    assert.equal(reply.lines[0].text, text);
  });
}

test('translation fallback for Russian audio shares the already pending English author read', async () => {
  const track = { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=' + videoId };
  let finish;
  let reads = 0;
  const player = runPlayer([track], () => new Promise((resolve) => {
    reads++;
    finish = resolve;
  }), 'ru');
  player.request(videoId);
  player.request(videoId, 'translation');
  assert.equal(reads, 1);
  finish({ text: async () => JSON.stringify({ events: [{ segs: [{ utf8: 'The ferry left.' }] }] }) });
  await settle();
  player.request(videoId, 'translation');
  await settle();
  assert.equal(reads, 1);
  assert.equal(player.replies().length, 1);
  assert.equal(player.replies('translation').length, 2);
  for (const reply of player.replies('translation')) {
    assert.equal(reply.lang, 'en');
    assert.deepEqual(reply.lines, player.replies()[0].lines);
  }
});
