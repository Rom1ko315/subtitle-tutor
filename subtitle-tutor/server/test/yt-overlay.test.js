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
const PERSIST = 'yt-player-caption-persistence';
const STICKY = 'yt-player-caption-sticky-language';

class FakeStorage {
  constructor(entries = {}) { this.items = new Map(Object.entries(entries)); }
  getItem(key) { return this.items.has(key) ? this.items.get(key) : null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
  dump() { return Object.fromEntries(this.items); }
}

// The fake player models what was seen on youtube.com: a track set while the video plays stores
// "captions on" (both keys), setOption({}) stores "off", and unloadModule leaves both keys alone.
function runPlayer(tracks, fetch, defaultAudioLanguage, onPlayerTrack, {
  local = {}, session = {}, captionsOn = false, playing = true, storeAfterMs = 0,
} = {}) {
  const location = new URL('https://www.youtube.com/watch?v=' + videoId);
  const messages = [];
  const playerCalls = [];
  let now = 0;
  let onNavigate;
  const timers = new Map();
  let timerId = 0;
  const fakeSetTimeout = (fn, ms = 0) => {
    timers.set(++timerId, { at: now + Math.max(0, Number(ms) || 0), fn });
    return timerId;
  };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let next;
      for (const entry of timers) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  }
  const response = {
    videoDetails: { videoId, channelId: 'UC-example', defaultAudioLanguage },
    microformat: { playerMicroformatRenderer: { category: 'Education' } },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  };
  const localStorage = new FakeStorage(local);
  const sessionStorage = new FakeStorage(session);
  const stored = (data) => JSON.stringify({ data, expiration: now + 1000, creation: now });
  const styles = new Set();
  const hidden = () => [...styles].some((style) => style.textContent.includes('caption-window'));
  const captions = { track: captionsOn ? { languageCode: 'en' } : {}, pressed: captionsOn, playing, renders: [], ad: false };
  const button = {
    getAttribute: (name) => name === 'aria-pressed' ? String(captions.pressed) : null,
    closest: (selector) => selector.includes('ytp-subtitles-button') ? button : null,
  };
  const listeners = { window: {}, document: {} };
  const listen = (target) => (type, listener) => { (listeners[target][type] ||= []).push(listener); };
  const emit = (target, type, event) => (listeners[target][type] || []).forEach((listener) => listener(event));
  const window = {
    fetch, localStorage, sessionStorage,
    postMessage: (message) => messages.push(message),
    addEventListener: listen('window'),
  };
  const menu = {
    closest: (selector) => /ytp-settings-menu|ytp-panel/.test(selector) && !selector.startsWith('.ytp-subtitles') ? menu : null,
  };
  const ytPlayer = {
    classList: { contains: (name) => captions.ad && name === 'ad-showing' },
    getPlayerResponse: () => response,
    getAudioTrack: () => response.videoDetails.defaultAudioLanguage &&
      { id: response.videoDetails.defaultAudioLanguage + '.1' },
    getOption: (module, option) => module === 'captions' && option === 'track' ? captions.track : undefined,
    loadModule: (name) => playerCalls.push(['load', name]),
    unloadModule: (name) => playerCalls.push(['unload', name]),
    setOption: (...args) => {
      playerCalls.push(args);
      const track = args[2] || {};
      if (track.languageCode) {
        captions.track = track;
        captions.pressed = true;
        captions.renders.push({ lang: track.languageCode, hidden: hidden() });
        const store = () => {
          localStorage.setItem(PERSIST, stored('true'));
          localStorage.setItem(STICKY, stored(track.languageCode));
        };
        // the real player may store "on" a little after setOption
        if (captions.playing && storeAfterMs) fakeSetTimeout(store, storeAfterMs);
        else if (captions.playing) store();
        onPlayerTrack?.(window, track);
      } else {
        captions.track = {};
        captions.pressed = false;
        localStorage.setItem(PERSIST, stored('false'));
      }
    },
  };
  const context = createContext({
    window, location, URL, URLSearchParams, XMLHttpRequest: class {}, AbortSignal,
    clearTimeout: fakeClearTimeout, setTimeout: fakeSetTimeout,
    Date: { now: () => now },
    document: {
      getElementById: (id) => id === 'movie_player' ? ytPlayer : null,
      querySelector: (selector) => selector.includes('ytp-subtitles-button') ? button : null,
      createElement: () => {
        const element = { textContent: '', remove: () => styles.delete(element) };
        return element;
      },
      head: { append: (element) => styles.add(element) },
      documentElement: { append: (element) => styles.add(element) },
      addEventListener: (type, listener) => {
        if (type === 'yt-navigate-finish') onNavigate = listener;
        listen('document')(type, listener);
      },
    },
  });
  for (const script of bundle) script.runInContext(context);
  const message = (data) => emit('window', 'message', { source: window, data });
  return {
    location, playerCalls, captions, localStorage, sessionStorage, messages, stored, hidden, advance, message,
    toggles: () => playerCalls.filter((call) => call[2]?.languageCode),
    setAudio: (lang) => { response.videoDetails.defaultAudioLanguage = lang; },
    navigate: (id) => {
      location.search = '?v=' + id;
      response.videoDetails.videoId = id;
      onNavigate();
    },
    // A trusted press of the CC button; YouTube then flips its captions and stores the choice.
    clickCC: (lang = 'en') => {
      emit('document', 'click', { isTrusted: true, target: button });
      captions.pressed = !captions.pressed;
      captions.track = captions.pressed ? { languageCode: lang } : {};
      localStorage.setItem(PERSIST, stored(String(captions.pressed)));
      if (captions.pressed) localStorage.setItem(STICKY, stored(lang));
    },
    // A trusted choice in the player's settings menu (a track, or "Off"), stored like a press.
    menuClick: () => emit('document', 'click', { isTrusted: true, target: menu }), // e.g. playback speed
    menuChoose: (lang) => {
      emit('document', 'click', { isTrusted: true, target: menu });
      captions.pressed = !!lang;
      captions.track = lang ? { languageCode: lang } : {};
      localStorage.setItem(PERSIST, stored(String(!!lang)));
      if (lang) localStorage.setItem(STICKY, stored(lang));
    },
    setAd: (on) => { captions.ad = on; },
    // Another tab of the same site changed a key.
    storageEvent: (key, value) => {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      emit('window', 'storage', { key, newValue: value, storageArea: localStorage });
    },
    request: (id, type = 'overlay') => message({ __subtitleTutor: 'yt-' + type + '-request', videoId: id, requestId: 'test-request' }),
    replies: (type = 'overlay') => messages.filter((msg) => msg.__subtitleTutor === 'yt-' + type + '-transcript'),
    requestMark: (requestId, t = 2.5, lateTextViaPlayer = false) => message({
      __subtitleTutor: 'yt-mark-lines', videoId: response.videoDetails.videoId, requestId, t, lateTextViaPlayer,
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

const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = async () => {
  for (let i = 0; i < 8; i++) await settle();
};

// Stored keys are byte-identical to the seed, the player shows no captions, and nothing was visible.
function assertCaptionsLeftAlone(player, local, session = {}) {
  assert.deepEqual(player.localStorage.dump(), local);
  assert.deepEqual(player.sessionStorage.dump(), session);
  assert.equal(player.captions.pressed, false);
  assert.ok(player.captions.renders.every((render) => render.hidden));
  player.advance(1000);
  assert.equal(player.hidden(), false);
  assert.deepEqual(player.localStorage.dump(), local);
}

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
  // The borrowed track is switched off through the player API and nothing stays stored.
  assert.deepEqual(player.playerCalls.map(([action]) => action), ['load', 'captions', 'captions', 'unload']);
  assert.deepEqual(plain(player.playerCalls[2]), ['captions', 'track', {}]);
  assertCaptionsLeftAlone(player, {});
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

const playerTranscript = (playerUrl) => async (url) => {
  const response = { text: async () => url === playerUrl ? transcript : '' };
  return { ...response, clone: () => response };
};
const seeded = {
  [PERSIST]: '{"data":"false","expiration":1,"creation":1}',
  [STICKY]: '{"data":"de","expiration":1,"creation":1}',
};

test('the panel, a mark and a later overlay share one player toggle per track', async () => {
  const track = { ...caption('en'), vssId: '.en' };
  const playerUrl = track.baseUrl + '&pot=fixture';
  const player = runPlayer([track], playerTranscript(playerUrl), 'en', (window) => void window.fetch(playerUrl),
    { local: seeded });
  player.message({ __subtitleTutor: 'yt-refetch' });
  player.requestMark('mark', 2.5, true);
  await flush();
  assert.equal(player.toggles().length, 1);
  assert.deepEqual(plain(player.toggles()[0][2]), { languageCode: 'en', vssId: '.en' });
  assert.equal(player.messages.find((msg) => msg.__subtitleTutor === 'yt-transcript').lines.length, 3);
  assert.equal(player.markReply('mark').source, 'player');
  player.request(videoId);
  await flush();
  assert.equal(player.replies()[0].lines.length, 3);
  assert.equal(player.toggles().length, 1);
  assertCaptionsLeftAlone(player, seeded);
});

test('a player timeout restores storage, turns captions off and cools the track down for 60 s', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {},
    { local: seeded, session: { [STICKY]: 'session' } });
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 1);
  assert.equal(player.hidden(), true);
  assert.deepEqual(player.localStorage.dump(), seeded); // put back right after setOption
  player.advance(8000);
  await flush();
  assert.equal(player.replies()[0].error, 'need_cc');
  assert.deepEqual(plain(player.playerCalls.slice(-2)), [['captions', 'track', {}], ['unload', 'captions']]);
  assertCaptionsLeftAlone(player, seeded, { [STICKY]: 'session' });
  player.request(videoId);
  await flush();
  assert.equal(player.replies()[1].error, 'need_cc');
  assert.equal(player.toggles().length, 1);
  player.advance(60_000);
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 2);
});

test('navigation during a player read restores storage and leaves captions off', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {},
    { local: seeded, session: { [PERSIST]: 'session' } });
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 1);
  player.localStorage.setItem(PERSIST, player.stored('true')); // the player stores again later
  player.navigate('nextVideo01');
  await flush();
  assert.equal(player.replies()[0].error, 'video_changed');
  assert.deepEqual(plain(player.playerCalls.slice(-2)), [['captions', 'track', {}], ['unload', 'captions']]);
  assertCaptionsLeftAlone(player, seeded, { [PERSIST]: 'session' });
  // a changed video is not a failed read: the track is not on cooldown
  player.navigate(videoId);
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 2);
});

test('CC pressed by the owner during a player read ends the read at once and leaves the captions on', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.request(videoId);
  await flush();
  player.clickCC(); // YouTube turns its hidden captions off and stores that
  player.advance(0);
  await flush();
  assert.equal(player.replies()[0].error, 'need_cc'); // no 8-second wait
  assert.equal(player.captions.pressed, true);
  assert.equal(player.playerCalls.some((call) => call[2] && !call[2].languageCode), false);
  assert.equal(player.hidden(), false);
  assert.equal(JSON.parse(player.localStorage.getItem(PERSIST)).data, 'true');
  assert.ok(player.messages.some((msg) => msg.__subtitleTutor === 'yt-cc-cleanup-done'));
  player.advance(1000);
  player.request(videoId); // no cooldown after the owner's press
  await flush();
  assert.equal(player.toggles().length, 3); // ours, the owner's "on", ours again
  player.advance(8000);
  assert.equal(player.captions.pressed, true); // he still has them on
});

test('captions the owner turned on before a player read come back with his track', async () => {
  const track = caption('en');
  const playerUrl = track.baseUrl + '&pot=fixture';
  const player = runPlayer([track], playerTranscript(playerUrl), 'en', (window) => void window.fetch(playerUrl));
  player.clickCC('de');
  player.advance(1000);
  const owner = player.localStorage.dump();
  player.request(videoId);
  await flush();
  assert.equal(player.replies()[0].lines.length, 3);
  assert.equal(player.captions.pressed, true);
  assert.deepEqual(plain(player.toggles().at(-1)[2]), { languageCode: 'de' });
  assert.deepEqual(player.localStorage.dump(), owner);
  assert.ok(player.captions.renders[0].hidden);
  assert.equal(player.hidden(), false);
});

test('a storage event from another tab refreshes the stored baseline', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.request(videoId);
  await flush();
  player.advance(9000);
  assert.deepEqual(player.localStorage.dump(), {});
  const other = '{"data":"true","expiration":5,"creation":5}';
  player.storageEvent(PERSIST, other);
  player.advance(500);
  player.navigate('nextVideo01');
  player.request('nextVideo01');
  await flush();
  assert.equal(player.toggles().length, 2);
  player.advance(9000);
  assert.deepEqual(player.localStorage.dump(), { [PERSIST]: other });
  assert.equal(player.captions.pressed, false);
});

test('the one-time cleanup removes an old "captions on" trace and turns the captions off', async () => {
  const trace = { [PERSIST]: '{"data":"true","expiration":1,"creation":1}', [STICKY]: seeded[STICKY] };
  const player = runPlayer([caption('en')], assert.fail, 'en', null, { local: trace, captionsOn: true });
  player.message({ __subtitleTutor: 'yt-cc-cleanup' });
  await flush();
  assert.deepEqual(player.localStorage.dump(), { [STICKY]: seeded[STICKY] });
  assert.equal(player.captions.pressed, false);
  assert.deepEqual(plain(player.playerCalls), [['captions', 'track', {}], ['unload', 'captions']]);
  assert.equal(player.messages.filter((msg) => msg.__subtitleTutor === 'yt-cc-cleanup-done').length, 1);
  player.advance(20_000);
  assert.equal(player.playerCalls.length, 2);
  assert.deepEqual(player.localStorage.dump(), { [STICKY]: seeded[STICKY] });
});

test('the cleanup keeps captions the owner turned on himself', async () => {
  const player = runPlayer([caption('en')], assert.fail, 'en', null, { local: seeded });
  player.clickCC();
  player.advance(1000);
  const owner = player.localStorage.dump();
  player.message({ __subtitleTutor: 'yt-cc-cleanup' });
  await flush();
  player.advance(20_000);
  assert.deepEqual(player.localStorage.dump(), owner);
  assert.equal(player.captions.pressed, true);
  assert.deepEqual(player.playerCalls, []);
  assert.ok(player.messages.some((msg) => msg.__subtitleTutor === 'yt-cc-cleanup-done'));
});

test('captions the owner switched off unnoticed end off, and his stored "off" is kept', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.clickCC();
  player.advance(1000);
  // turned off in a way the extension does not see; YouTube stores "off"
  player.captions.pressed = false;
  player.captions.track = {};
  player.localStorage.setItem(PERSIST, player.stored('false'));
  const off = player.localStorage.dump();
  player.request(videoId);
  await flush();
  player.advance(9000);
  assert.equal(player.captions.pressed, false);
  assert.deepEqual(plain(player.playerCalls.slice(-2)), [['captions', 'track', {}], ['unload', 'captions']]);
  assert.deepEqual(player.localStorage.dump(), off);
  // the owner flag is gone: a later read on another video ends off too
  player.navigate('nextVideo01');
  player.request('nextVideo01');
  await flush();
  player.advance(9000);
  assert.equal(player.captions.pressed, false);
  assert.deepEqual(player.localStorage.dump(), off);
});

test('a track chosen in the player menu counts as the owner turning captions on', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.menuChoose('fr');
  player.advance(1000);
  const owner = player.localStorage.dump();
  player.request(videoId);
  await flush();
  player.advance(9000);
  assert.equal(player.captions.pressed, true);
  assert.deepEqual(plain(player.toggles().at(-1)[2]), { languageCode: 'fr' });
  assert.deepEqual(player.localStorage.dump(), owner);
  assert.ok(player.messages.some((msg) => msg.__subtitleTutor === 'yt-cc-cleanup-done'));
});

test('a menu choice during a player read ends the read and leaves the choice as it is', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.request(videoId);
  await flush();
  const calls = player.playerCalls.length;
  player.menuChoose(null);
  player.advance(0);
  await flush();
  assert.equal(player.replies()[0].error, 'need_cc');
  assert.equal(player.playerCalls.length, calls);
  assert.equal(player.captions.pressed, false);
  player.advance(1000);
  assert.equal(player.hidden(), false);
  assert.equal(player.captions.pressed, false);
  assert.equal(JSON.parse(player.localStorage.getItem(PERSIST)).data, 'false');
});

test('no borrowing while an ad plays: the read waits for the ad to end', async () => {
  const track = caption('en');
  const playerUrl = track.baseUrl + '&pot=fixture';
  const player = runPlayer([track], playerTranscript(playerUrl), 'en', (window) => void window.fetch(playerUrl));
  player.setAd(true);
  player.request(videoId);
  await flush();
  player.advance(5000);
  await flush();
  assert.equal(player.toggles().length, 0);
  assert.equal(player.replies().length, 0);
  player.setAd(false);
  player.advance(500);
  await flush();
  assert.equal(player.toggles().length, 1);
  assert.equal(player.replies()[0].lines.length, 3);
});

test('the panel reload and an owner CC press clear the player cooldown', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {});
  player.request(videoId);
  await flush();
  player.advance(9000);
  await flush();
  player.message({ __subtitleTutor: 'yt-refetch' });
  await flush();
  assert.equal(player.toggles().length, 2);
  player.advance(9000);
  await flush();
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 2); // cooling down again
  player.clickCC(); // on and off again: the owner's presses do not go through setOption
  player.clickCC();
  player.advance(1000);
  player.request(videoId);
  await flush();
  assert.equal(player.toggles().length, 3);
});

test('a track with a vssId is set once more without it when the player stays silent for 3 s', async () => {
  const track = { ...caption('en'), vssId: '.en.xyz' };
  const playerUrl = track.baseUrl + '&pot=fixture';
  const player = runPlayer([track], playerTranscript(playerUrl), 'en', (window, option) => {
    if (!option.vssId) void window.fetch(playerUrl);
  });
  player.request(videoId);
  await flush();
  assert.equal(player.replies().length, 0);
  player.advance(3000);
  await flush();
  assert.deepEqual(plain(player.toggles().map((call) => call[2])), [
    { languageCode: 'en', vssId: '.en.xyz' }, { languageCode: 'en' },
  ]);
  assert.equal(player.replies()[0].lines.length, 3);
  assertCaptionsLeftAlone(player, {});
});

test('a menu click during a read does not take the player\'s late "captions on" as the owner\'s choice', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {},
    { local: seeded, storeAfterMs: 200 });
  player.request(videoId);
  await flush();
  player.advance(100);
  player.menuClick(); // the owner changes the speed; the player stores "on" 100 ms later
  player.advance(600);
  await flush();
  assert.equal(player.replies().length, 0); // the read goes on
  player.advance(8000);
  await flush();
  assert.equal(player.replies()[0].error, 'need_cc');
  assertCaptionsLeftAlone(player, seeded);
});

test('a menu "Off" during a read with a late-storing player still counts as the owner\'s choice', async () => {
  const player = runPlayer([caption('en')], async () => ({ text: async () => '' }), 'en', () => {},
    { local: seeded, storeAfterMs: 200 });
  player.request(videoId);
  await flush();
  player.advance(300);
  player.menuChoose(null);
  player.advance(0);
  await flush();
  assert.equal(player.replies()[0].error, 'need_cc');
  assert.equal(player.captions.pressed, false);
  assert.equal(JSON.parse(player.localStorage.getItem(PERSIST)).data, 'false');
});

test('a storage event stops the trace cleanup, so the owner\'s new setting from another tab survives', async () => {
  const trace = { [PERSIST]: '{"data":"true","expiration":1,"creation":1}' };
  const player = runPlayer([caption('en')], assert.fail, 'en', null, { local: trace, captionsOn: true });
  player.message({ __subtitleTutor: 'yt-cc-cleanup' });
  await flush();
  assert.equal(player.captions.pressed, false);
  const calls = player.playerCalls.length;
  // the owner turns captions on in another tab; this tab's player follows
  const owner = '{"data":"true","expiration":9,"creation":9}';
  player.storageEvent(PERSIST, owner);
  player.captions.pressed = true;
  player.advance(5000);
  assert.equal(player.playerCalls.length, calls);
  assert.equal(player.captions.pressed, true);
  assert.deepEqual(player.localStorage.dump(), { [PERSIST]: owner });
});
