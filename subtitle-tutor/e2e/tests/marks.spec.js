const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const {
  CAPTION_KEYS, fakeYouTube, launchWithExtension, openVideo, playerCaptions, readOverlay, seek, storedCaptionKeys, test,
  waitForIframeOwner,
} = require('./helpers');

const savedMarks = (fakeServer) => fakeServer.requests.filter((r) =>
  r.path === '/marks' && r.method === 'POST' && r.body);

test('a blind YouTube mark is saved before its late caption patch', async ({ extension, staticServer, fakeServer }) => {
  const videoId = 'M4rkFixture';
  const url = 'https://www.youtube.com/video.html?v=' + videoId;
  const captions = { cue: 'The marked caption.', prev: 'Before the mark.', next: 'After the mark.' };
  // Serve only the local fixture under a YouTube URL so the production content path runs.
  await extension.context.route('https://www.youtube.com/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!['/video.html', '/media/en-short.webm'].includes(pathname)) return route.abort();
    await route.fulfill({ response: await extension.context.request.get(staticServer.url + pathname) });
  });
  await extension.context.addInitScript(({ videoId, captions }) => {
    window.markLineRequests = [];
    window.addEventListener('message', (event) => {
      const request = event.data;
      if (event.source !== window || request?.__subtitleTutor !== 'yt-mark-lines') return;
      event.stopImmediatePropagation();
      window.markLineRequests.push(request);
      window.postMessage({
        __subtitleTutor: 'yt-mark-lines-result', videoId, requestId: request.requestId,
        ...(request.t > 3 ? { source: 'none', reason: 'empty', canUsePlayer: true } :
          { ...captions, lang: 'en', kind: 'manual', source: 'direct', reason: 'ok' }),
      }, '*');
    }, true);
  }, { videoId, captions });
  const { page, video } = await openVideo(extension, url);
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await seek(video, 2);
  expect((await readOverlay(cdp)).cue).toBe('');
  await page.bringToFront();
  await page.keyboard.press('Alt+m');

  const markCalls = () => fakeServer.requests.filter(({ path }) => path === '/marks' || path.startsWith('/marks/client/'));
  await expect.poll(() => markCalls().map(({ method, status }) => [method, status])).toEqual([['POST', 200], ['PATCH', 200]]);
  const [saved, filled] = markCalls();
  expect(saved.body).toMatchObject({ kind: 'video', t: 2, text: '', source: 'none', url, clientId: expect.any(String) });
  expect(filled.path).toBe('/marks/client/' + saved.body.clientId);
  expect(filled.body).toEqual({ text: captions.cue, prev: captions.prev, next: captions.next, source: 'youtube-late', lang: 'en' });
  await expect.poll(() => fakeServer.requests.filter(({ path }) => path === '/diag/mark-late-text').map(({ body }) => body))
    .toEqual([{ source: 'direct', reason: 'ok', mark: 'none', clientId: saved.body.clientId }]);
  expect(await page.evaluate(() => window.markLineRequests)).toEqual([
    { __subtitleTutor: 'yt-mark-lines', videoId, t: 2, requestId: expect.any(String) },
  ]);
  expect((await readOverlay(cdp)).cue).toBe('');
  await expect(page).toHaveURL(url);

  await seek(video, 5);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => fakeServer.requests.filter(({ path }) => path === '/diag/mark-late-text').length).toBe(2);
  await expect.poll(() => savedMarks(fakeServer).length).toBe(2);
  const secondMark = savedMarks(fakeServer)[1].body;
  expect(fakeServer.requests.filter(({ path }) => path === '/diag/mark-late-text')[1].body)
    .toEqual({ source: 'none', reason: 'flag_off', mark: 'none', clientId: secondMark.clientId });
  expect(await page.evaluate(() => window.markLineRequests.length)).toBe(2);
  expect(markCalls().map(({ method }) => method)).toEqual(['POST', 'PATCH', 'POST']);
});

test('Russian audio fills blind and ASR marks from Russian captions, ignoring the English dub', async ({
  extension, staticServer, fakeServer,
}) => {
  const videoId = 'M4rkRussian';
  const url = 'https://www.youtube.com/video.html?v=' + videoId;
  const asr = [
    { start: 1, end: 3.5, text: 'Я видел, как они уехали вчера вечером.', lang: 'ru' },
    { start: 4, end: 6, text: 'Мы пришли на остановку утром.', lang: 'ru' },
  ];
  const captions = ['Они уехали вчера вечером!', 'Поезд остановился на пустой станции.'];
  const timedText = [];
  await extension.context.route('https://www.youtube.com/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/timedtext') {
      const lang = searchParams.get('lang');
      timedText.push(lang);
      return route.fulfill({ json: { events: asr.map(({ start, end }, i) => ({
        tStartMs: start * 1000, dDurationMs: (end - start) * 1000,
        segs: [{ utf8: lang === 'ru' ? captions[i] : 'English dub' }],
      })) } });
    }
    if (!['/video.html', '/media/en-short.webm'].includes(pathname)) return route.abort();
    await route.fulfill({ response: await extension.context.request.get(staticServer.url + pathname) });
  });
  await extension.context.addInitScript((videoId) => {
    window.ytInitialPlayerResponse = {
      videoDetails: { videoId, channelId: 'test-channel' },
      captions: { playerCaptionsTracklistRenderer: {
        audioTracks: [{ audioTrackId: 'ru.1' }],
        captionTracks: ['en', 'ru'].map((lang) => ({
          languageCode: lang, kind: 'asr', baseUrl: '/api/timedtext?v=' + videoId + '&lang=' + lang,
        })),
      } },
    };
  }, videoId);
  const { page, video } = await openVideo(extension, url);
  const patches = () => fakeServer.requests.filter(({ method, path }) => method === 'PATCH' && path.startsWith('/marks/client/'));
  const diagnostics = () => fakeServer.requests.filter(({ path }) => path === '/diag/mark-late-text').map(({ body }) => body);
  await page.bringToFront();
  await seek(video, 2);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => patches().map(({ body }) => body)).toEqual([
    { text: captions[0], prev: '', next: captions[1], source: 'youtube-late', lang: 'ru' },
  ]);
  await extension.sw.evaluate(async ({ url, lines }) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    await chrome.tabs.sendMessage(tab.id, { type: 'mark:capture-lines', url, lines, lag: 0 }, { frameId: 0 });
  }, { url, lines: asr });

  await page.keyboard.press('Alt+m');
  await expect.poll(() => diagnostics().length).toBe(2);
  await seek(video, 5);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => patches().length).toBe(2);
  await expect.poll(() => diagnostics().length).toBe(3);
  const [blind, same, different] = savedMarks(fakeServer).map(({ body }) => body);
  expect([blind.source, same.source, different.source]).toEqual(['none', 'asr', 'asr']);
  expect(same.text).toBe(asr[0].text);
  expect(different.text).toBe(asr[1].text);
  expect(patches()[1]).toMatchObject({
    path: '/marks/client/' + different.clientId,
    body: { alt_text: captions[1], alt_source: 'youtube-asr', lang: 'ru' },
  });
  expect(diagnostics()).toEqual([blind, same, different].map(({ clientId, source: mark }) =>
    ({ clientId, mark, reason: 'ok', source: 'direct' })));
  expect(timedText).toEqual(['ru']);
});

test('Russian-layout Alt+C, Alt+T and Alt+M use the physical key codes', async ({ extension, staticServer, fakeServer }) => {
  const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await page.evaluate(() => {
    window.layoutKeys = [];
    window.addEventListener('keydown', ({ code, key, altKey, isTrusted }) => {
      window.layoutKeys.push({ code, key, altKey, isTrusted });
    }, true);
  });
  async function press(code, key) {
    // CDP gives the page a trusted KeyboardEvent with a layout-independent code.
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers: 1, code, key });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 1, code, key });
  }

  await seek(video, 2);
  expect((await readOverlay(cdp)).cue).toBe('');
  await press('KeyC', 'с');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: '' });
  await press('KeyT', 'е');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ translation: 'RU: ' + streamLines[0].text });
  await press('KeyM', 'ь');
  await expect.poll(() => savedMarks(fakeServer).map(({ body }) => body)).toMatchObject([
    { kind: 'video', t: 2, text: streamLines[0].text },
  ]);
  expect(await page.evaluate(() => window.layoutKeys)).toEqual([
    { code: 'KeyC', key: 'с', altKey: true, isTrusted: true },
    { code: 'KeyT', key: 'е', altKey: true, isTrusted: true },
    { code: 'KeyM', key: 'ь', altKey: true, isTrusted: true },
  ]);
});

test('panel recovery injects mark dependencies into an already open video tab', async ({ staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const extension = await launchWithExtension({ skipDeclarativeContentAt: url });
  try {
    const tabPage = await extension.context.newPage();
    await tabPage.goto(url);
    await tabPage.evaluate(() => window.videoReady);
    const tabId = await extension.sw.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
      return tab.id;
    }, url);
    const scriptIsPresent = () => extension.sw.evaluate(async (id) => {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: id }, func: () => window.__subtitleTutorCS === true,
      });
      return result;
    }, tabId);
    expect(await scriptIsPresent()).toBe(false);

    await extension.sw.evaluate((server) => chrome.storage.local.set({ settings: { server } }), fakeServer.url);
    const panel = await extension.context.newPage();
    await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
    const injected = await panel.evaluate((id) => chrome.runtime.sendMessage({ type: 'bg:inject-content', tabId: id }), tabId);
    expect(injected).toEqual({ ok: true });
    expect(await scriptIsPresent()).toBe(true);

    await tabPage.bringToFront();
    await tabPage.keyboard.press('Alt+m');
    await expect.poll(() => savedMarks(fakeServer)[0]?.body).toMatchObject({
      kind: 'video', url, clientId: expect.any(String),
    });
  } finally {
    await extension.close();
  }
});

test('Alt+M and Alt+Right pressed outside the iframe mark the elected video', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/wrapper.html';
  const frameUrl = staticServer.url + '/video.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<button id="outside">Outside player</button><iframe width="680" height="400" src="/video.html"></iframe>',
  }));
  await page.goto(url);
  const video = page.frameLocator('iframe').locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  await waitForIframeOwner(extension, page, frameUrl);
  await page.locator('#outside').focus();

  await seek(video, 2);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer)[0]?.body).toMatchObject({ kind: 'video', url: frameUrl, t: 2 });
  await seek(video, 4);
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => savedMarks(fakeServer).map(({ body }) => body.t)).toEqual([2, 4]);
  await expect(page).toHaveURL(url);
});

test('the mark dot confirms queueing while the server is unavailable and retry keeps the client ID', async ({
  extension, staticServer, fakeServer,
}) => {
  fakeServer.setUnavailable('/marks', true);
  const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await page.keyboard.press('Alt+m');
  await expect.poll(() => readOverlay(cdp), { intervals: [25, 50, 100] }).toMatchObject({ markDot: true });

  await expect.poll(() => savedMarks(fakeServer).length).toBe(1);
  const first = savedMarks(fakeServer)[0].body;
  expect(first.clientId).toBeTruthy();
  const queued = () => extension.sw.evaluate(async () => (await chrome.storage.session.get('markQueue')).markQueue);
  expect(await queued()).toEqual([first]);
  await expect.poll(() => readOverlay(cdp), { timeout: 2000 }).toMatchObject({ markDot: false });

  fakeServer.setUnavailable('/marks', false);
  await seek(video, 2);
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer).length).toBe(3);
  expect(savedMarks(fakeServer)[1].body).toEqual(first);
  expect(savedMarks(fakeServer)[2].body).toMatchObject({ t: 2, clientId: expect.any(String) });
  expect(savedMarks(fakeServer)[2].body.clientId).not.toBe(first.clientId);
  await expect.poll(queued).toEqual([]);
});

test('a permanently rejected mark does not block the next mark', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const { page, video } = await openVideo(extension, url);
  const rejected = await extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => chrome.runtime.sendMessage({
        type: 'cs:mark', body: { kind: 'word', term: '', text: 'Example cue' },
      }),
    });
    return result;
  }, url);
  expect(rejected).toMatchObject({ ok: true, clientId: expect.any(String) });
  const statuses = () => savedMarks(fakeServer).map(({ status }) => status);
  await expect.poll(statuses).toEqual([400]);

  await seek(video, 2);
  await page.keyboard.press('Alt+m');
  await expect.poll(statuses).toEqual([400, 200]);
  expect(savedMarks(fakeServer)[1].body).toMatchObject({ kind: 'video', t: 2, url });
  await expect.poll(() => extension.sw.evaluate(async () => {
    return (await chrome.storage.session.get('markQueue')).markQueue;
  })).toEqual([]);
});

test('Alt+M and Alt+Right save cue context while the video keeps playing', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const { page, video } = await openVideo(extension, url);
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  const marks = () => savedMarks(fakeServer);

  // Give Alt+Right an actual forward history entry to navigate to.
  await page.evaluate(() => new Promise((resolve) => {
    history.pushState({}, '', '?forward=1');
    window.addEventListener('popstate', resolve, { once: true });
    history.back();
  }));
  await page.keyboard.press('Alt+c');
  await seek(video, 2);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, markDot: false });

  await page.evaluate(() => document.body.append(document.createElement('input')));
  const input = page.locator('input');
  await input.focus();
  await page.keyboard.press('Alt+m');
  await input.evaluate((el) => el.remove());
  expect(marks()).toHaveLength(0);

  await video.evaluate((v) => {
    v.playbackRate = 0.25;
    window.pauseCount = 0;
    v.addEventListener('pause', () => window.pauseCount++);
    return v.play();
  });
  await page.keyboard.press('Alt+m');
  await expect.poll(() => readOverlay(cdp), { intervals: [25, 50, 100] }).toMatchObject({ markDot: true });
  await expect.poll(() => marks()[0]?.body).toMatchObject({
    kind: 'video', text: streamLines[0].text, prev: '', next: streamLines[1].text, source: 'asr', lang: 'en', url,
  });
  expect(marks()[0].body.t).toBeGreaterThanOrEqual(2);
  expect(marks()[0].body.t).toBeLessThan(3.5);
  await expect.poll(() => readOverlay(cdp), { timeout: 2000 }).toMatchObject({ markDot: false });
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(marks()[0].body.t);
  expect(await page.evaluate(() => window.pauseCount)).toBe(0);
  await expect(page).toHaveURL(url);

  await seek(video, 4.5);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[1].text });
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => readOverlay(cdp), { intervals: [25, 50, 100] }).toMatchObject({ markDot: true });
  await expect.poll(() => marks()[1]?.body).toMatchObject({
    kind: 'video', text: streamLines[1].text, prev: streamLines[0].text, next: '', source: 'asr', url,
  });
  expect(marks()[1].body.t).toBeGreaterThanOrEqual(4.5);
  expect(marks()[1].body.t).toBeLessThan(6);
  await expect.poll(() => readOverlay(cdp), { timeout: 2000 }).toMatchObject({ markDot: false });
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(marks()[1].body.t);
  expect(await video.evaluate((v) => v.paused)).toBe(false);
  expect(await page.evaluate(() => window.pauseCount)).toBe(0);
  expect(marks()).toHaveLength(2);
  await expect(page).toHaveURL(url);
});

test('Alt+Right is not cancelled on a page without video or selected text', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/article.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<p>Ordinary article text.</p>' }));
  await page.goto(url);
  await expect.poll(() => extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return false;
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.__subtitleTutorCS === true,
    });
    return result;
  }, url)).toBe(true);

  const seen = await page.evaluate(() => {
    let prevented;
    window.addEventListener('keydown', (event) => { prevented = event.defaultPrevented; }, { once: true });
    // Test the DOM fallback independently of Chrome's own handling of the shortcut.
    const event = new KeyboardEvent('keydown', { altKey: true, code: 'ArrowRight', key: 'ArrowRight',
      bubbles: true, cancelable: true });
    const allowed = document.body.dispatchEvent(event);
    return { allowed, prevented };
  });
  expect(seen).toEqual({ allowed: true, prevented: false });
  expect(savedMarks(fakeServer)).toHaveLength(0);
});

test('tab-capture lag can select recent text without shifting the saved playback time', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const { page, video } = await openVideo(extension, url);
  await seek(video, 5);
  await extension.sw.evaluate(async ({ url, lines }) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    await chrome.tabs.sendMessage(tab.id, { type: 'mark:capture-lines', url, lines, lag: 3 }, { frameId: 0 });
  }, { url, lines: [streamLines[0]] });
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer)[0]?.body).toMatchObject({
    t: 5, source: 'asr', text: streamLines[0].text, url,
  });
});

test('a blind mark filled through the player (lateTextViaPlayer) leaves YouTube captions off and the setting untouched', async ({
  extension, staticServer, fakeServer,
}) => {
  fakeServer.setLateTextViaPlayer(true);
  const videoId = 'M4rkPlayer1';
  const events = Array.from({ length: 8 }, (_, i) => ({ tStartMs: 1000 * i, dDurationMs: 1000, segs: [{ utf8: 'Line ' + i }] }));
  const tracks = [{ languageCode: 'en', baseUrl: '/api/timedtext?v=' + videoId + '&lang=en' }];
  const [PERSIST, STICKY] = CAPTION_KEYS;
  const seed = { [PERSIST]: '{"data":"false","expiration":1,"creation":1}', [STICKY]: '{"data":"de","expiration":1,"creation":1}' };
  const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events, local: seed });
  const { page, video } = await openVideo(extension, yt.url);
  await page.bringToFront();
  await video.evaluate((v) => {
    v.loop = true;
    return v.play();
  });
  await page.keyboard.press('Alt+m');
  const patches = () => fakeServer.requests.filter(({ method, path }) => method === 'PATCH' && path.startsWith('/marks/client/'));
  await expect.poll(() => patches().length).toBe(1);
  expect(patches()[0].body).toMatchObject({ text: expect.stringMatching(/^Line \d$/), source: 'youtube-late', lang: 'en' });
  await expect.poll(() => fakeServer.requests.filter(({ path }) => path === '/diag/mark-late-text').map(({ body }) => body.source))
    .toEqual(['player']);
  expect(yt.playerReads()).toHaveLength(1);
  await video.evaluate((v) => v.pause());
  await page.waitForTimeout(1500);
  expect(await storedCaptionKeys(page)).toEqual(Object.fromEntries(Object.entries(seed).map(([key, raw]) => ['localStorage:' + key, raw])));
  const after = await playerCaptions(page);
  expect(after).toMatchObject({ pressed: 'false', showing: false, visible: [] });
  expect(after.samples).toBeGreaterThan(10);
});

async function youTubeMarkFixture(extension, staticServer, videoId) {
  const tracks = [{ languageCode: 'en', baseUrl: '/api/timedtext?v=' + videoId + '&lang=en' }];
  const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events: [] });
  const { page, video } = await openVideo(extension, yt.url);
  await page.bringToFront();
  await video.evaluate((v) => v.pause());
  return { page, video };
}

test('a YouTube mark ignores the player bar (time and chapter) and is saved as blind', async ({ extension, staticServer, fakeServer }) => {
  const { page } = await youTubeMarkFixture(extension, staticServer, 'M4rkBarText');
  // Like the 2026 player UI: time and chapter title in a bar over the lower part of the video.
  await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.className = 'ytp-time-display ytp-chapter-caption';
    bar.textContent = '3:01 / 20:33 About The Projects';
    Object.assign(bar.style, { position: 'absolute', left: '8px', top: '300px', width: '640px', textAlign: 'center', zIndex: 5 });
    document.body.append(bar);
  });
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => savedMarks(fakeServer).length).toBe(1);
  const mark = savedMarks(fakeServer)[0].body;
  expect(mark).toMatchObject({ kind: 'video', source: 'none', text: '' });
});

test('a YouTube mark still takes the native caption segment on screen', async ({ extension, staticServer, fakeServer }) => {
  const { page } = await youTubeMarkFixture(extension, staticServer, 'M4rkNative1');
  await page.evaluate(() => {
    const windowEl = document.createElement('div');
    windowEl.className = 'caption-window';
    Object.assign(windowEl.style, { position: 'absolute', left: '8px', top: '300px', width: '640px', textAlign: 'center', zIndex: 5 });
    const segment = document.createElement('span');
    segment.className = 'ytp-caption-segment';
    segment.textContent = 'The native caption line.';
    windowEl.append(segment);
    document.querySelector('#movie_player .ytp-caption-window-container').append(windowEl);
  });
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => savedMarks(fakeServer).length).toBe(1);
  expect(savedMarks(fakeServer)[0].body).toMatchObject({ kind: 'video', source: 'dom', text: 'The native caption line.' });
});
