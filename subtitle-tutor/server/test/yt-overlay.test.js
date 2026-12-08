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

function runPlayer(tracks, fetch, defaultAudioLanguage, onPlayerTrack) {
  const location = new URL('https://www.youtube.com/watch?v=' + videoId);
  const messages = [];
  const playerCalls = [];
  let now = 0;
  let onNavigate;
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
    Date: { now: () => now },
    document: {
      getElementById: () => ({
        getPlayerResponse: () => response,
        getAudioTrack: () => response.videoDetails.defaultAudioLanguage &&
          { id: response.videoDetails.defaultAudioLanguage + '.1' },
        loadModule: (name) => playerCalls.push(['load', name]),
        unloadModule: (name) => playerCalls.push(['unload', name]),
        setOption: (...args) => {
          playerCalls.push(args);
          onPlayerTrack?.(window, args[2]);
        },
      }),
      addEventListener: (type, listener) => { if (type === 'yt-navigate-finish') onNavigate = listener; },
    },
  });
  for (const script of bundle) script.runInContext(context);
  return {
    location, playerCalls,
    advance: (ms) => { now += ms; },
    setAudio: (lang) => { response.videoDetails.defaultAudioLanguage = lang; },
    navigate: (id) => {
      location.search = '?v=' + id;
      response.videoDetails.videoId = id;
      onNavigate();
    },
    request: (id, type = 'overlay') => onMessage({
      source: window, data: { __subtitleTutor: 'yt-' + type + '-request', videoId: id, requestId: 'test-request' },
    }),
    replies: (type = 'overlay') => messages.filter((msg) => msg.__subtitleTutor === 'yt-' + type + '-transcript'),
    requestMark: (requestId, t = 2.5, lateTextViaPlayer = false) => onMessage({
      source: window, data: { __subtitleTutor: 'yt-mark-lines', videoId: response.videoDetails.videoId, requestId, t, lateTextViaPlayer },
    }),
    markReply: (requestId) => {
      const reply = messages.find((msg) => msg.__subtitleTutor === 'yt-mark-lines-result' && msg.requestId === requestId);
      return reply && { ...reply };
    },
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

const caption = (languageCode, kind) => ({
  languageCode, kind, baseUrl: `/api/timedtext?v=${videoId}&lang=${languageCode}&kind=${kind || 'manual'}`,
});
const envelope = (requestId, source, reason = 'ok') => ({ __subtitleTutor: 'yt-mark-lines-result', videoId, requestId, source, reason });
const transcript = JSON.stringify({ events: [
  { tStartMs: 4000, dDurationMs: 1000, segs: [{ utf8: 'After' }] },
  { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: 'Before' }] },
  { tStartMs: 2000, dDurationMs: 1000, segs: [{ utf8: 'Marked' }] },
] });

test('mark lookups prefer English author captions and share one direct read', async () => {
  const author = caption('en-GB');
  const fetches = [];
  const player = runPlayer([caption('fr'), caption('en', 'asr'), author], async (url) => {
    fetches.push(url);
    return { text: async () => transcript };
  });
  player.requestMark('marked');
  player.requestMark('gap', 7.5);
  await settle();
  assert.deepEqual(player.markReply('marked'), {
    ...envelope('marked', 'direct'), cue: 'Marked', prev: 'Before', next: 'After', lang: 'en-GB', kind: 'manual',
  });
  assert.deepEqual(player.markReply('gap'), envelope('gap', 'none', 'no_cue'));
  player.requestMark('later', 4.5);
  await settle();
  assert.equal(player.markReply('later').cue, 'After');
  assert.deepEqual(fetches, [author.baseUrl + '&fmt=json3']);
  assert.deepEqual(player.playerCalls, []);
});

test('Russian audio uses Russian ASR directly even with a loaded English overlay and an English ASR dub', async () => {
  const author = caption('en');
  const dub = caption('en', 'asr');
  const spoken = caption('ru', 'asr');
  const fetches = [];
  const player = runPlayer([dub, author, spoken], async (url) => {
    fetches.push(url);
    return { text: async () => url.includes('&lang=ru') ? transcript.replace('Marked', 'Реплика') : transcript };
  }, 'ru');
  player.request(videoId, 'overlay');
  await settle();
  player.requestMark('overlay');
  await settle();
  assert.deepEqual(player.markReply('overlay'), {
    ...envelope('overlay', 'direct'), cue: 'Реплика', prev: 'Before', next: 'After', lang: 'ru', kind: 'asr',
  });

  player.request(videoId, 'translation');
  await settle();
  player.requestMark('spoken');
  await settle();
  assert.deepEqual(player.markReply('spoken'), {
    ...envelope('spoken', 'reuse'), cue: 'Реплика', prev: 'Before', next: 'After', lang: 'ru', kind: 'asr',
  });
  assert.deepEqual(fetches, [author.baseUrl + '&fmt=json3', spoken.baseUrl + '&fmt=json3']);
  assert.deepEqual(player.playerCalls, []);
});

test('marks await a pending spoken translation read, then reuse it without a second fetch', async () => {
  const dub = caption('en', 'asr');
  const spoken = caption('ru', 'asr');
  const fetches = [];
  let finish;
  const player = runPlayer([dub, spoken], (url) => new Promise((resolve) => {
    fetches.push(url);
    finish = resolve;
  }), 'ru');
  player.request(videoId, 'translation');
  player.requestMark('waiting');
  assert.equal(player.markReply('waiting'), undefined);
  assert.deepEqual(fetches, [spoken.baseUrl + '&fmt=json3']);
  finish({ text: async () => transcript.replace('Marked', 'Реплика') });
  await settle();
  player.requestMark('ready');
  await settle();
  for (const id of ['waiting', 'ready']) {
    assert.deepEqual(player.markReply(id), {
      ...envelope(id, 'reuse'), cue: 'Реплика', prev: 'Before', next: 'After', lang: 'ru', kind: 'asr',
    });
  }
  assert.deepEqual(fetches, [spoken.baseUrl + '&fmt=json3']);
  assert.deepEqual(player.playerCalls, []);
});

test('marks reuse a same-language English overlay caption read', async () => {
  const author = caption('en-GB');
  const reads = [];
  const player = runPlayer([author], async (url) => {
    reads.push(url);
    return { text: async () => transcript };
  }, 'en');
  player.request(videoId);
  player.requestMark('same');
  await settle();
  assert.deepEqual(player.markReply('same'), {
    ...envelope('same', 'reuse'), cue: 'Marked', prev: 'Before', next: 'After', lang: 'en-GB', kind: 'manual',
  });
  assert.deepEqual(reads, [author.baseUrl + '&fmt=json3']);
});

test('English ASR works on its own and lateTextViaPlayer:false leaves the player alone', async () => {
  const track = caption('en', 'asr');
  const auto = runPlayer([track], async () => ({ text: async () => transcript }));
  const fetches = [];
  const author = caption('en');
  const blocked = runPlayer([author, track], async (url) => {
    fetches.push(url);
    return { text: async () => '' };
  });
  const wrongLang = runPlayer([track], () => { fetches.push('unexpected'); }, 'ru');
  const noTrack = runPlayer([], () => { fetches.push('unexpected'); }, 'ru');
  auto.requestMark('auto');
  blocked.requestMark('blocked', 2.5, false);
  wrongLang.requestMark('dub', 2.5, true);
  noTrack.requestMark('missing');
  await settle();
  assert.equal(auto.markReply('auto').kind, 'asr');
  assert.deepEqual(blocked.markReply('blocked'), { ...envelope('blocked', 'none', 'empty'), canUsePlayer: true });
  assert.deepEqual(wrongLang.markReply('dub'), envelope('dub', 'none', 'wrong_lang'));
  assert.deepEqual(noTrack.markReply('missing'), envelope('missing', 'none', 'no_track'));
  assert.deepEqual(fetches, [author.baseUrl + '&fmt=json3']);
  assert.deepEqual(blocked.playerCalls, []);
  assert.deepEqual(wrongLang.playerCalls, []);
  assert.deepEqual(noTrack.playerCalls, []);
});

test('the opted-in player fallback runs after the empty direct read without fetching directly again', async () => {
  const track = caption('en');
  const playerUrl = track.baseUrl + '&pot=fixture';
  const fetches = [];
  const player = runPlayer([track], async (url) => {
    fetches.push(url);
    const response = { text: async () => url === playerUrl ? transcript : '' };
    return { ...response, clone: () => response };
  }, 'en', (window) => void window.fetch(playerUrl));
  player.requestMark('direct');
  await settle();
  assert.deepEqual(player.markReply('direct'), { ...envelope('direct', 'none', 'empty'), canUsePlayer: true });
  player.requestMark('player', 2.5, true);
  await settle();
  assert.deepEqual(player.markReply('player'), {
    ...envelope('player', 'player'), cue: 'Marked', prev: 'Before', next: 'After', lang: 'en', kind: 'manual',
  });
  assert.deepEqual(fetches, [track.baseUrl + '&fmt=json3', playerUrl]);
  assert.deepEqual(player.playerCalls.map(([action]) => action), ['load', 'captions', 'unload']);
});

test('a mark reply is empty if the video changes during the fetch', async () => {
  const player = runPlayer([caption('en', 'asr')], async () => ({ text: async () => transcript }));
  player.requestMark('navigation', 2.5, true);
  player.location.search = '?v=another';
  await settle();
  assert.deepEqual(player.markReply('navigation'), envelope('navigation', 'none', 'changed'));
  assert.deepEqual(player.playerCalls, []);
});

test('a pending caption from the previous audio track cannot fill a mark', async () => {
  const player = runPlayer([caption('en', 'asr'), caption('ru', 'asr')],
    async () => ({ text: async () => transcript }), 'en');
  player.requestMark('audio-change');
  player.setAudio('ru');
  await settle();
  assert.deepEqual(player.markReply('audio-change'), envelope('audio-change', 'none', 'wrong_lang'));
});

for (const [name, failure, reason] of [
  ['empty response', () => ({ text: async () => '' }), 'empty'],
  ['network error', () => { throw new Error('network'); }, 'empty'],
  ['timeout', () => { throw new DOMException('timed out', 'TimeoutError'); }, 'timeout'],
]) {
  test(`a direct read can retry after the 60-second cooldown following a ${name}`, async () => {
    let reads = 0;
    const player = runPlayer([caption('en')], () => ++reads === 1 ? failure() : { text: async () => transcript });
    player.requestMark('failed');
    await settle();
    assert.equal(player.markReply('failed').reason, reason);
    player.advance(59_999);
    player.requestMark('cooldown');
    await settle();
    assert.equal(player.markReply('cooldown').reason, reason);
    assert.equal(reads, 1);
    player.advance(1);
    player.requestMark('retried');
    player.requestMark('shared');
    await settle();
    assert.equal(player.markReply('retried').cue, 'Marked');
    assert.equal(player.markReply('shared').cue, 'Marked');
    assert.equal(reads, 2);
  });
}

test('a failed shared read puts the mark direct path on cooldown', async () => {
  let reads = 0;
  const player = runPlayer([caption('en')],
    async () => ({ text: async () => ++reads === 1 ? '' : transcript }),
    'en', () => { throw new Error('player unavailable'); });
  player.request(videoId, 'translation');
  player.requestMark('waiting');
  await settle();
  assert.deepEqual(player.markReply('waiting'), envelope('waiting', 'none', 'empty'));
  player.requestMark('cooldown');
  await settle();
  assert.equal(player.markReply('cooldown').reason, 'empty');
  assert.equal(reads, 1);
  player.advance(60_000);
  player.requestMark('retried');
  await settle();
  assert.equal(player.markReply('retried').cue, 'Marked');
  assert.equal(reads, 2);
});

test('the mark cache keeps the three most recently visited videos', async () => {
  let reads = 0;
  const player = runPlayer([caption('en')], async () => {
    reads++;
    return { text: async () => transcript };
  });
  for (const id of [videoId, 'second', 'third']) {
    player.navigate(id);
    player.requestMark(id);
    await settle();
  }
  player.navigate('fourth');
  player.navigate('second');
  player.requestMark('still-cached');
  await settle();
  assert.equal(reads, 3);
  player.navigate(videoId);
  player.requestMark('evicted');
  await settle();
  assert.equal(player.markReply('evicted').cue, 'Marked');
  assert.equal(reads, 4);
});
