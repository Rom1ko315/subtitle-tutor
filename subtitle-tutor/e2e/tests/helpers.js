const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { cp, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { chromium, expect, test: base } = require('@playwright/test');
const { startFakeServer, startLoopbackServer } = require('./fake-server');

const extensionDir = path.resolve(__dirname, '../../extension');
const pagesDir = path.resolve(__dirname, '../pages');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.webm': 'audio/webm',
};

async function launchWithExtension({ skipDeclarativeContentAt, translationRetryMs } = {}) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-e2e-'));
  let context;
  async function close() {
    try {
      await context?.close();
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  try {
    let loadedExtension = extensionDir;
    if (skipDeclarativeContentAt || translationRetryMs !== undefined) {
      loadedExtension = path.join(profile, 'extension');
      await cp(extensionDir, loadedExtension, { recursive: true });
    }
    if (skipDeclarativeContentAt) {
      const file = path.join(loadedExtension, 'manifest.json');
      const manifest = JSON.parse(await readFile(file, 'utf8'));
      const entry = manifest.content_scripts.find(({ js }) => js.includes('content.js'));
      entry.exclude_globs = [skipDeclarativeContentAt];
      await writeFile(file, JSON.stringify(manifest));
    }
    if (translationRetryMs !== undefined) {
      const file = path.join(loadedExtension, 'content.js');
      const original = await readFile(file, 'utf8');
      const patched = original.replace(/const TRANSLATION_RETRY_MS = [\d_]+;/, `const TRANSLATION_RETRY_MS = ${translationRetryMs};`);
      if (patched === original) throw new Error('Could not shorten the overlay translation retry');
      await writeFile(file, patched);
    }
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + loadedExtension,
        '--load-extension=' + loadedExtension,
      ],
    });
    const sw = context.serviceWorkers()[0] ||
      await context.waitForEvent('serviceworker', { timeout: 15_000 });
    return { context, sw, extId: new URL(sw.url()).hostname, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function waitForIframeOwner(extension, page, frameUrl) {
  await extension.sw.evaluate(async ({ url, frameUrl }) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    const frame = frames.find((entry) => entry.frameId > 0 && entry.url === frameUrl);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frame.frameId] },
      func: () => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          chrome.runtime.onMessage.removeListener(onMessage);
          reject(new Error('Timed out waiting for iframe ownership'));
        }, 8000);
        function onMessage(message) {
          if (message.type !== 'frame:owners' || !message.subtitles) return;
          clearTimeout(timer);
          chrome.runtime.onMessage.removeListener(onMessage);
          resolve(true);
        }
        chrome.runtime.onMessage.addListener(onMessage);
      }),
    });
    if (!result) throw new Error('Iframe ownership was not granted');
  }, { url: page.url(), frameUrl });
}

async function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      const file = path.resolve(pagesDir, '.' + pathname);
      const contentType = contentTypes[path.extname(file)];
      if (!contentType || !file.startsWith(pagesDir + path.sep)) {
        res.writeHead(404).end();
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': data.length });
      res.end(data);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    }
  });
  return startLoopbackServer(server);
}

async function openVideo(extension, url) {
  const page = await extension.context.newPage();
  await page.goto(url);
  await page.evaluate(() => window.videoReady);
  await expect.poll(() => extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return false;
    return (await chrome.tabs.sendMessage(tab.id, { type: 'cmd', cmd: 'state' }, { frameId: 0 }))?.ok;
  }, url).catch(() => false)).toBe(true);
  const video = page.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  return { page, video };
}

async function seek(video, position) {
  return video.evaluate((v, t) => new Promise((resolve) => {
    if (v.currentTime === t) return resolve(t);
    v.addEventListener('seeked', () => resolve(v.currentTime), { once: true });
    v.currentTime = t;
  }), position);
}

const attribute = (node, name) => node.attributes?.filter((_, i) => i % 2 === 0).includes(name);
// Same-origin iframe documents are included, so an overlay inside a video iframe is found too.
const children = (node) => node.contentDocument ? [...(node.children || []), node.contentDocument] : node.children || [];
const text = (node) => node.nodeType === 3 ? node.nodeValue : children(node).map(text).join('');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
}

// Text of the pool-underlined pieces, one entry per match (a match may span word buttons and spaces).
function poolTexts(node) {
  const groups = [];
  let lastId;
  (function walk(current) {
    const attrs = current.attributes || [];
    const at = attrs.findIndex((value, i) => i % 2 === 0 && value === 'data-pool');
    if (at >= 0) {
      if (attrs[at + 1] !== lastId) groups.push('');
      lastId = attrs[at + 1];
      groups[groups.length - 1] += text(current);
      return;
    }
    children(current).forEach(walk);
  })(node);
  return groups;
}

async function readOverlay(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const host = find(root, (node) => attribute(node, 'data-st-subs-overlay'));
  if (!host) return { cue: '', translation: '', markDot: false, flash: '' };
  const shadow = host.shadowRoots[0];
  const part = (name) => find(shadow, (node) => node.attributes?.includes(name));
  const visible = (el) => !!el && !attribute(host, 'hidden') && !attribute(el, 'hidden');
  const cue = part('line') || part('line with-translation');
  const translation = part('translation');
  const status = part('status');
  const flash = part('flash');
  return {
    cue: visible(cue) ? text(cue) : '',
    translation: visible(translation) ? text(translation) : '',
    markDot: visible(part('mark-dot')),
    flash: visible(flash) ? text(flash) : '',
    status: visible(status) ? status.attributes[status.attributes.indexOf('data-state') + 1] : '',
    mode: shadow.shadowRootType,
    hasWordButton: !!find(shadow, (node) => node.nodeName === 'BUTTON' && attribute(node, 'data-word')),
    pool: visible(cue) ? poolTexts(cue) : [],
  };
}

const CAPTION_KEYS = ['yt-player-caption-persistence', 'yt-player-caption-sticky-language'];

// Runs in the page: a #movie_player that behaves like YouTube's as seen on youtube.com.
// A track set while the video plays stores "captions on" (both keys) and shows a caption window;
// setOption({}) stores "off"; unloadModule removes the windows but keeps the keys and the pressed CC
// button; a video starts with captions when the stored setting says so; the CC button stores the
// choice like a user's press. A sampler records every caption window that was ever visible.
// `videos` ({id: {channelId, audio, tracks, late}}) serves several videos by the id in the URL; a `late`
// video has no player response until fakePlayer.respond(). fakePlayer.go(id) is an SPA navigation
// whose player still answers for the previous video until fakePlayer.respond(id).
function fakePlayerScript({ videoId, tracks, local, audio, channelId = 'test-channel', videos }) {
  if (!['www.youtube.com', 'music.youtube.com'].includes(location.hostname)) return;
  const [PERSIST, STICKY] = ['yt-player-caption-persistence', 'yt-player-caption-sticky-language'];
  const urlVideoId = () => new URLSearchParams(location.search).get('v') ||
    location.pathname.match(/^\/(?:shorts|embed)\/([\w-]{11})/)?.[1];
  const responseFor = (id) => {
    const entry = videos?.[id] || {};
    return {
      videoDetails: {
        videoId: id, channelId: entry.channelId ?? channelId, title: 'The Last Ferry', author: 'River Walks',
        get defaultAudioLanguage() { return entry.audioLate && !window.fakePlayer?.audioKnown ? undefined : entry.audio ?? audio; },
      },
      // `audioLate`: channel and category are known at once, the audio language only after fakePlayer.audioKnown = true
      ...(entry.audioLate ? { microformat: { playerMicroformatRenderer: { category: 'Education' } } } : {}),
      captions: { playerCaptionsTracklistRenderer: { captionTracks: entry.tracks || tracks } },
    };
  };
  if (videos && Object.hasOwn(videos, urlVideoId())) {
    videoId = urlVideoId();
    tracks = videos[videoId].tracks || tracks;
  }
  if (!videos?.[videoId]?.late) window.ytInitialPlayerResponse = responseFor(videoId);
  if (!sessionStorage.getItem('fixtureSeeded')) {
    sessionStorage.setItem('fixtureSeeded', '1');
    for (const [key, raw] of Object.entries(local)) localStorage.setItem(key, raw);
  }
  const stored = (data) => JSON.stringify({ data, expiration: Date.now() + 2592e6, creation: Date.now() });
  const storedData = (raw) => {
    try {
      return JSON.parse(raw)?.data;
    } catch {}
  };
  const fake = window.fakePlayer = { samples: 0, visible: [], startedOn: false, calls: [] };
  fake.go = (id) => history.pushState({}, '', '/watch?v=' + id);
  fake.respond = (id = urlVideoId()) => {
    window.ytInitialPlayerResponse = responseFor(id);
    document.dispatchEvent(new Event('yt-navigate-finish'));
  };
  let track = {};
  let root;
  let button;
  let windows;
  const playing = () => !!document.querySelector('video') && !document.querySelector('video').paused;
  const shown = (el) => getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
  function sample(where) {
    fake.samples++;
    for (const el of root.querySelectorAll('.caption-window')) {
      if (shown(el)) fake.visible.push({ where, text: el.textContent });
    }
  }
  function render(on) {
    windows.replaceChildren();
    button.setAttribute('aria-pressed', String(on));
    if (!on) return;
    const captionWindow = document.createElement('div');
    captionWindow.className = 'caption-window';
    captionWindow.textContent = 'Native caption (' + track.languageCode + ')';
    windows.append(captionWindow);
    sample('render');
  }
  function setTrack(next, byUser) {
    track = next;
    if (!next.languageCode) {
      localStorage.setItem(PERSIST, stored('false'));
      render(false);
      return;
    }
    if (playing() || byUser) {
      localStorage.setItem(PERSIST, stored('true'));
      localStorage.setItem(STICKY, stored(next.languageCode));
    }
    render(true);
    // the player's own request carries a PO token
    const params = new URLSearchParams({ v: videoId, lang: next.languageCode, pot: 'fixture-token' });
    if (next.kind) params.set('kind', next.kind);
    setTimeout(() => window.fetch('/api/timedtext?' + params).catch(() => {}), 150);
  }
  function build() {
    root = document.createElement('div');
    root.id = 'movie_player';
    button = document.createElement('button');
    button.className = 'ytp-subtitles-button ytp-button';
    button.textContent = 'CC';
    button.setAttribute('aria-pressed', 'false');
    windows = document.createElement('div');
    windows.className = 'ytp-caption-window-container';
    root.append(button, windows);
    Object.assign(root, {
      getPlayerResponse: () => window.ytInitialPlayerResponse,
      getCurrentTime: () => document.querySelector('video')?.currentTime || 0,
      loadModule: (name) => fake.calls.push(['load', name]),
      unloadModule: (name) => {
        fake.calls.push(['unload', name]);
        windows.replaceChildren();
      },
      getOption: (module, option) => module === 'captions' && option === 'track' ? track : undefined,
      setOption: (module, option, value) => {
        fake.calls.push(['set', value?.languageCode || '']);
        if (module === 'captions' && option === 'track') setTrack(value || {}, false);
      },
    });
    button.addEventListener('click', () => setTrack(button.getAttribute('aria-pressed') === 'true' ? {} :
      { languageCode: tracks[0].languageCode, ...(tracks[0].kind ? { kind: tracks[0].kind } : {}) }, true));
    document.body.append(root);
    if (storedData(localStorage.getItem(PERSIST)) === 'true') {
      fake.startedOn = true;
      track = { languageCode: storedData(localStorage.getItem(STICKY)) || tracks[0].languageCode };
      render(true);
    }
    const frame = () => {
      sample('frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  if (document.body) build();
  else document.addEventListener('DOMContentLoaded', build, { once: true });
}

// Serves video.html as https://www.youtube.com/watch?v=<videoId> with the fake player. Direct
// timedtext requests get YouTube's empty answer without a PO token; the player's own get `events`.
async function fakeYouTube(extension, staticServer, {
  videoId, tracks, events, local = {}, audio = 'en', channelId = 'test-channel', videos, extraHosts = [],
}) {
  const timedText = [];
  const handler = async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/timedtext') {
      timedText.push(Object.fromEntries(searchParams));
      return searchParams.get('pot') ? route.fulfill({ json: { events } }) : route.fulfill({ body: '' });
    }
    if (pathname !== '/watch' && pathname !== '/media/en-short.webm') return route.abort();
    const fixture = pathname === '/watch' ? '/video.html' : pathname;
    return route.fulfill({ response: await extension.context.request.get(staticServer.url + fixture) });
  };
  await extension.context.route('https://www.youtube.com/**', handler);
  for (const host of extraHosts) await extension.context.route('https://' + host + '/**', handler);
  await extension.context.addInitScript(fakePlayerScript, { videoId, tracks, local, audio, channelId, videos });
  return { url: 'https://www.youtube.com/watch?v=' + videoId, timedText, playerReads: () => timedText.filter((q) => q.pot) };
}

// Present caption keys in the page's localStorage and sessionStorage, raw.
function storedCaptionKeys(page) {
  return page.evaluate((keys) => {
    const out = {};
    for (const area of ['localStorage', 'sessionStorage']) {
      for (const key of keys) {
        const raw = window[area].getItem(key);
        if (raw !== null) out[area + ':' + key] = raw;
      }
    }
    return out;
  }, CAPTION_KEYS);
}

function playerCaptions(page) {
  return page.evaluate(() => ({
    pressed: document.querySelector('#movie_player .ytp-subtitles-button').getAttribute('aria-pressed'),
    showing: [...document.querySelectorAll('#movie_player .caption-window')]
      .some((el) => getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0),
    startedOn: window.fakePlayer.startedOn,
    samples: window.fakePlayer.samples,
    visible: window.fakePlayer.visible,
    calls: window.fakePlayer.calls,
  }));
}

const test = base.extend({
  translationRetryMs: [undefined, { option: true }],
  staticServer: async ({}, use) => {
    const server = await startStaticServer();
    try {
      await use(server);
    } finally {
      await server.close();
    }
  },
  fakeServer: async ({}, use) => {
    const server = await startFakeServer();
    try {
      await use(server);
    } finally {
      await server.close();
    }
  },
  extension: async ({ fakeServer, translationRetryMs }, use) => {
    const extension = await launchWithExtension({ translationRetryMs });
    try {
      await extension.sw.evaluate(async (server) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, server } });
      }, fakeServer.url);
      await use(extension);
    } finally {
      await extension.close();
    }
  },
});

module.exports = {
  CAPTION_KEYS, fakeYouTube, launchWithExtension, openVideo, playerCaptions, readOverlay, seek, startStaticServer,
  storedCaptionKeys, test, waitForIframeOwner,
};
