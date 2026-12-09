const { expect } = require('@playwright/test');
const { fakeYouTube, openVideo, playerCaptions, test } = require('./helpers');

// Auto-start by language (owner, 2026-12-09): Alt+C «on» on an English video starts our subtitles on
// every English video of any channel; «off» on a channel makes it an exception; Russian videos and
// other sites go by the channel / host as before.
const UC = (c) => 'UC' + c.repeat(22);
const ch = { A: UC('a'), B: UC('b'), C: UC('c'), R1: UC('r'), R2: UC('s'), N: UC('n'), J: UC('j'), D: UC('d'), E: UC('e'), F: UC('f') };
const V = {
  A: 'videoAAAAA1', B: 'videoBBBBB1', B2: 'videoBBBBB2', C: 'videoCCCCC1', R1: 'videoRRRRR1', R1b: 'videoRRRRR2',
  R2: 'videoSSSSS1', N: 'videoNNNNN1', J: 'videoJJJJJ1', D: 'videoDDDDD1', E: 'videoEEEEE1', F: 'videoFFFFF1',
};
const track = (id, lang) => [{ languageCode: lang, baseUrl: '/api/timedtext?v=' + id + '&lang=' + lang }];
const videos = {
  [V.A]: { channelId: ch.A, audio: 'en', tracks: track(V.A, 'en') },
  [V.B]: { channelId: ch.B, audio: 'en', tracks: track(V.B, 'en') },
  [V.B2]: { channelId: ch.B, audio: 'en', tracks: track(V.B2, 'en') },
  [V.C]: { channelId: ch.C, audio: 'en', tracks: track(V.C, 'en') },
  [V.R1]: { channelId: ch.R1, audio: 'ru', tracks: track(V.R1, 'ru') },
  [V.R1b]: { channelId: ch.R1, audio: 'ru', tracks: track(V.R1b, 'ru') },
  [V.R2]: { channelId: ch.R2, audio: 'ru', tracks: track(V.R2, 'ru') },
  // no audio language: only an author English track (the language rule must not guess from it)
  [V.N]: { channelId: ch.N, audio: '', tracks: track(V.N, 'en') },
  [V.J]: { channelId: ch.J, audio: 'ja', tracks: track(V.J, 'en') },
  // a background tab: its player answers only when the test says so
  [V.D]: { channelId: ch.D, audio: 'en', tracks: track(V.D, 'en'), late: true },
  [V.E]: { channelId: ch.E, audio: 'en', tracks: track(V.E, 'en'), late: true },
  // channel and category at once, the audio language a bit later
  [V.F]: { channelId: ch.F, audio: 'en', tracks: track(V.F, 'en'), audioLate: true },
};
const events = [{ tStartMs: 0, dDurationMs: 6000, segs: [{ utf8: 'The ferry left at dawn.' }] }];
const ytUrl = (id) => 'https://www.youtube.com/watch?v=' + id;
const QUIET_MS = 3000;

async function setup(extension, staticServer, seed = {}, extraHosts = []) {
  if (Object.keys(seed).length) await extension.sw.evaluate((seed) => chrome.storage.local.set(seed), seed);
  // every overlay read our content script asks the page for (the sign that the lines started)
  await extension.context.addInitScript(() => {
    window.overlayRequests = [];
    window.addEventListener('message', (e) => {
      if (e.data?.__subtitleTutor === 'yt-overlay-request') window.overlayRequests.push(e.data.videoId);
    });
  });
  return fakeYouTube(extension, staticServer, { videoId: V.A, tracks: track(V.A, 'en'), events, videos, extraHosts });
}

const stored = (extension) => extension.sw.evaluate(() => chrome.storage.local.get(['subsByChannel', 'subsByLang']));
const pushes = (fakeServer) => fakeServer.requests.filter((r) => r.path === '/stream/push' && r.body).length;

// What the content script of the top frame says about the overlay ('off' = not started).
function overlayState(extension, page) {
  return extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return null;
    return (await chrome.tabs.sendMessage(tab.id, { type: 'display:state' }, { frameId: 0 }).catch(() => null))?.state ?? null;
  }, page.url());
}

async function expectStarted(extension, page, id) {
  await expect.poll(() => overlayState(extension, page), { timeout: 10_000 }).not.toBe('off');
  if (id) await expect.poll(() => page.evaluate(() => window.overlayRequests), { timeout: 10_000 }).toContain(id);
}

async function expectNotStarted(extension, page, fakeServer, id) {
  const before = pushes(fakeServer);
  await page.waitForTimeout(QUIET_MS);
  expect(await overlayState(extension, page)).toBe('off');
  if (id) expect(await page.evaluate(() => window.overlayRequests)).not.toContain(id);
  expect(pushes(fakeServer)).toBe(before);
}

// Content scripts share the extension's isolated world with scripting.executeScript: there the test
// makes the tab look hidden or shown (headless Chromium keeps every tab visible).
function setHidden(extension, page, hidden) {
  return extension.sw.evaluate(async ([url, hidden]) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      args: [hidden],
      func: (hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      },
    });
  }, [page.url(), hidden]);
}

async function open(extension, id) {
  return (await openVideo(extension, ytUrl(id))).page;
}

test('Alt+C on an English video starts English videos of other channels by themselves', async ({
  extension, staticServer, fakeServer,
}) => {
  const yt = await setup(extension, staticServer);
  const a = await open(extension, V.A);
  await expectNotStarted(extension, a, fakeServer, V.A);
  expect(await stored(extension)).toEqual({ subsByChannel: {}, subsByLang: {} });
  await a.keyboard.press('Alt+c');
  await expectStarted(extension, a, V.A);
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { [ch.A]: true }, subsByLang: { en: true } });
  await a.close();

  const b = await open(extension, V.B);
  await expectStarted(extension, b, V.B);
  expect(await stored(extension)).toEqual({ subsByChannel: { [ch.A]: true }, subsByLang: { en: true } });
  // the lines come through the player; YouTube's own captions stay off
  await expect.poll(() => yt.playerReads().some((q) => q.v === V.B), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => playerCaptions(b), { timeout: 5000 }).toMatchObject({ pressed: 'false', showing: false, startedOn: false });
});

test('Alt+C «off» on a channel makes it an exception; «on» there lifts it', async ({ extension, staticServer, fakeServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } });
  const b = await open(extension, V.B);
  await expectStarted(extension, b, V.B);
  await b.keyboard.press('Alt+c');
  await expect.poll(() => overlayState(extension, b)).toBe('off');
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { [ch.B]: false }, subsByLang: { en: true } });
  await b.close();

  let b2 = await open(extension, V.B2);
  await expectNotStarted(extension, b2, fakeServer, V.B2);
  await b2.close();
  const c = await open(extension, V.C);
  await expectStarted(extension, c, V.C);
  await c.close();

  b2 = await open(extension, V.B2);
  await expectNotStarted(extension, b2, fakeServer, V.B2);
  await b2.keyboard.press('Alt+c');
  await expectStarted(extension, b2, V.B2);
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { [ch.B]: true }, subsByLang: { en: true } });
  await b2.reload();
  await b2.evaluate(() => window.videoReady);
  await expectStarted(extension, b2, V.B2);
});

test('Russian videos go by the channel: Alt+C there remembers only that channel', async ({ extension, staticServer, fakeServer }) => {
  await setup(extension, staticServer, {
    subsByChannel: {}, subsByLang: { en: true }, display: { ru: { orig: true, trans: false } },
  });
  const r1 = await open(extension, V.R1);
  await expectNotStarted(extension, r1, fakeServer, V.R1);
  await r1.keyboard.press('Alt+c');
  await expectStarted(extension, r1, V.R1);
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { [ch.R1]: true }, subsByLang: { en: true } });
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { [ch.R1]: true }, subsByLang: { en: true } });
  await r1.close();

  const r2 = await open(extension, V.R2);
  await expectNotStarted(extension, r2, fakeServer, V.R2);
  await r2.close();
  const r1b = await open(extension, V.R1b);
  await expectStarted(extension, r1b, V.R1b);
});

test('a video without an audio language or in another language does not start by the language', async ({
  extension, staticServer, fakeServer,
}) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } });
  const n = await open(extension, V.N);
  await expectNotStarted(extension, n, fakeServer, V.N);
  await n.close();
  const j = await open(extension, V.J);
  await expectNotStarted(extension, j, fakeServer, V.J);
});

test('SPA navigation: the previous video\'s player answer never starts the next one', async ({
  extension, staticServer, fakeServer,
}) => {
  await setup(extension, staticServer, { subsByChannel: { [ch.B]: false }, subsByLang: { en: true } });
  const page = await open(extension, V.A);
  await expectStarted(extension, page, V.A);
  // B belongs to an exception channel; until its own answer the player still answers for A
  await page.evaluate((id) => window.fakePlayer.go(id), V.B);
  await expectNotStarted(extension, page, fakeServer, V.B);
  await page.evaluate((id) => window.fakePlayer.respond(id), V.B);
  await expectNotStarted(extension, page, fakeServer, V.B);
  // from the exception channel to a new English channel: the start waits for C's own answer
  await page.evaluate((id) => window.fakePlayer.go(id), V.C);
  await expectNotStarted(extension, page, fakeServer, V.C);
  await page.evaluate((id) => window.fakePlayer.respond(id), V.C);
  await expectStarted(extension, page, V.C);
});

test('a repeat from the panel skips the language auto-start once', async ({ extension, staticServer, fakeServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } });
  await extension.sw.evaluate((key) => chrome.storage.session.set({ subsSuppressOnce: { [key]: Date.now() + 60_000 } }), 'yt:' + V.B);
  const b = await open(extension, V.B);
  await expectNotStarted(extension, b, fakeServer, V.B);
  await b.reload();
  await b.evaluate(() => window.videoReady);
  await expectStarted(extension, b, V.B);
});

test('other sites go by the host: the language neither starts them nor is written there', async ({
  extension, staticServer, fakeServer,
}) => {
  await extension.sw.evaluate(() => chrome.storage.local.set({ subsByChannel: {}, subsByLang: { en: true } }));
  const { page } = await openVideo(extension, staticServer.url + '/video.html');
  await expectNotStarted(extension, page, fakeServer);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => pushes(fakeServer)).toBeGreaterThan(0);
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { '127.0.0.1': true }, subsByLang: { en: true } });
});

test('Alt+C on another site with a clean profile does not turn a language on', async ({ extension, staticServer, fakeServer }) => {
  const { page } = await openVideo(extension, staticServer.url + '/video.html');
  await page.keyboard.press('Alt+c');
  await expect.poll(() => pushes(fakeServer)).toBeGreaterThan(0);
  await expect.poll(() => stored(extension)).toEqual({ subsByChannel: { '127.0.0.1': true }, subsByLang: {} });
});

test('a background tab starts by the language only when shown; hiding it does not stop the lines', async ({
  extension, staticServer, fakeServer,
}) => {
  await setup(extension, staticServer, { subsByChannel: { [ch.E]: true }, subsByLang: { en: true } });
  const d = await open(extension, V.D);
  await setHidden(extension, d, true);
  await d.evaluate(() => window.fakePlayer.respond());
  await expectNotStarted(extension, d, fakeServer, V.D);
  await setHidden(extension, d, false);
  await expectStarted(extension, d, V.D);
  await setHidden(extension, d, true);
  await d.waitForTimeout(QUIET_MS);
  expect(await overlayState(extension, d)).not.toBe('off');
  await d.close();

  // a channel turned on starts in a hidden tab as before
  const e = await open(extension, V.E);
  await setHidden(extension, e, true);
  await e.evaluate(() => window.fakePlayer.respond());
  await expectStarted(extension, e, V.E);
});

test('Shorts and embedded players go by the channel only', async ({ extension, staticServer, fakeServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } });
  const media = await extension.context.request.get(staticServer.url + '/media/en-short.webm');
  const mediaBody = await media.body();
  const page = (await extension.context.request.get(staticServer.url + '/video.html'));
  const pageBody = await page.body();
  const serve = (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/media/en-short.webm')) return route.fulfill({ body: mediaBody, contentType: 'audio/webm' });
    return route.fulfill({ body: pageBody, contentType: 'text/html; charset=utf-8' });
  };
  await extension.context.route('https://www.youtube.com/shorts/**', serve);
  await extension.context.route('https://www.youtube.com/embed/**', serve);
  await extension.context.route('https://host.test/**', (route) => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><title>Host</title><iframe src="https://www.youtube.com/embed/' + V.A + '" width="700" height="420" allow="autoplay"></iframe>',
  }));

  const shortUrl = 'https://www.youtube.com/shorts/' + V.A;
  const { page: shorts } = await openVideo(extension, shortUrl);
  await expectNotStarted(extension, shorts, fakeServer);
  expect(await shorts.evaluate(() => window.overlayRequests)).toEqual([]);
  await shorts.close();

  const host = await extension.context.newPage();
  await host.goto('https://host.test/page.html');
  const frame = () => host.frames().find((f) => f.url().includes('/embed/'));
  await expect.poll(() => !!frame()).toBe(true);
  await frame().evaluate(() => window.videoReady);
  await host.waitForTimeout(QUIET_MS);
  expect(await frame().evaluate(() => window.overlayRequests)).toEqual([]);
  expect(pushes(fakeServer)).toBe(0);
  await host.close();

  // the channel itself still starts Shorts
  await extension.sw.evaluate((channel) => chrome.storage.local.set({ subsByChannel: { [channel]: true } }), ch.A);
  const { page: shortsAgain } = await openVideo(extension, shortUrl);
  await expectStarted(extension, shortsAgain, V.A);
});

test('a tab whose extension was reloaded does not throw on Alt+T / Alt+C', async ({ extension, staticServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: {} });
  const page = await open(extension, V.A);
  await expect.poll(() => extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    return (await chrome.tabs.sendMessage(tab.id, { type: 'display:state' }, { frameId: 0 }).catch(() => null))?.lang;
  }, page.url())).toBe('en');
  const cdp = await extension.context.newCDPSession(page);
  const thrown = [];
  const contexts = [];
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => thrown.push(exceptionDetails.exception?.description || exceptionDetails.text));
  cdp.on('Runtime.executionContextCreated', ({ context }) => contexts.push(context));
  await cdp.send('Runtime.enable');
  await extension.sw.evaluate(() => chrome.runtime.reload()).catch(() => {});
  // wait until the content script's context is really gone (its isolated world has no chrome.runtime.id)
  const extContext = contexts.find((c) => c.origin.startsWith('chrome-extension://'));
  expect(extContext).toBeTruthy();
  await expect.poll(async () => (await cdp.send('Runtime.evaluate', {
    contextId: extContext.id, expression: 'chrome.runtime?.id ?? "gone"',
  })).result.value, { timeout: 10_000 }).toBe('gone');
  await page.keyboard.press('Alt+t');
  await page.keyboard.press('Alt+c');
  await page.waitForTimeout(300); // the keys are handled in the page's event loop; nothing to poll for
  expect(thrown).toEqual([]);
});

test('a context lost while the overlay resolves the video language does not throw', async ({ extension, staticServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: {} });
  const page = await open(extension, V.D); // no player response yet: the language is unknown
  const cdp = await extension.context.newCDPSession(page);
  const thrown = [];
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => thrown.push(exceptionDetails.exception?.description || exceptionDetails.text));
  await cdp.send('Runtime.enable');
  await page.keyboard.press('Alt+t'); // remembered until the language is known
  await expect.poll(() => overlayState(extension, page)).not.toBe('off');
  // the extension's messaging breaks (as when it was reloaded) while the context still looks alive
  await extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: () => {
        const original = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (msg) => {
          if (msg?.type === 'cs:display') throw new Error('Extension context invalidated.');
          return original(msg);
        };
      },
    });
  }, page.url());
  await page.evaluate(() => window.fakePlayer.respond());
  await page.waitForTimeout(1500);
  expect(thrown).toEqual([]);
});

test('an audio language that becomes known after the channel and category still starts the video', async ({
  extension, staticServer, fakeServer,
}) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } });
  const f = await open(extension, V.F);
  await f.waitForTimeout(1500); // several publishMeta rounds with channel and category but no audio language
  expect(await overlayState(extension, f)).toBe('off');
  await f.evaluate(() => { window.fakePlayer.audioKnown = true; });
  await expectStarted(extension, f, V.F);
});

test('YouTube Music does not start by the language; www.youtube.com does', async ({ extension, staticServer, fakeServer }) => {
  await setup(extension, staticServer, { subsByChannel: {}, subsByLang: { en: true } }, ['music.youtube.com']);
  const { page: music } = await openVideo(extension, 'https://music.youtube.com/watch?v=' + V.B);
  await expectNotStarted(extension, music, fakeServer, V.B);
  await music.close();
  const www = await open(extension, V.B);
  await expectStarted(extension, www, V.B);
});
