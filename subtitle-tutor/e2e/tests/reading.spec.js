const { expect } = require('@playwright/test');
const { openVideo, seek, test } = require('./helpers');

const savedMarks = (server) => server.requests.filter(({ method, path, status }) =>
  method === 'POST' && path === '/marks' && status === 200).map(({ body }) => body);

async function selectText(locator) {
  return locator.evaluate((element) => {
    const selection = getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
}

// The content script flag lives in the isolated world: check it in every frame of the tab.
function contentScriptsReady(extension, url) {
  return extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return false;
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true }, func: () => window.__subtitleTutorCS === true,
    });
    return results.length > 0 && results.every(({ result }) => result);
  }, url).catch(() => false);
}

async function openCommentVideo(extension, staticServer) {
  const videoId = 'M4rkFixture';
  const url = 'https://www.youtube.com/video.html?v=' + videoId;
  await extension.context.route('https://www.youtube.com/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!['/video.html', '/media/en-short.webm'].includes(pathname)) return route.abort();
    await route.fulfill({ response: await extension.context.request.get(staticServer.url + pathname) });
  });
  await extension.context.addInitScript(() => {
    window.markLineRequests = [];
    window.addEventListener('message', (event) => {
      const request = event.data;
      if (event.source !== window || request?.__subtitleTutor !== 'yt-mark-lines') return;
      event.stopImmediatePropagation();
      window.markLineRequests.push(request);
      window.postMessage({
        __subtitleTutor: 'yt-mark-lines-result', videoId: request.videoId, requestId: request.requestId,
        source: 'none', reason: 'empty',
      }, '*');
    }, true);
  });
  const { page, video } = await openVideo(extension, url);
  await page.evaluate(() => {
    // On YouTube <html lang> is the interface language, not the comment's.
    document.documentElement.lang = 'ru';
    const player = document.createElement('div');
    player.id = 'movie_player';
    const video = document.querySelector('video');
    video.before(player);
    player.append(video);
    player.insertAdjacentHTML('beforeend', '<p id="controls">Player settings</p>');
    player.insertAdjacentHTML('afterend',
      '<div id="comments"><p>I watched this today. The <em>selected phrase</em> fits here. Thanks!</p></div>');
  });
  await seek(video, 2);
  await page.bringToFront();
  await video.evaluate((element) => {
    window.pauseCount = 0;
    element.addEventListener('pause', () => window.pauseCount++);
    element.playbackRate = 0.25;
    return element.play();
  });
  return { page, video, url, videoId };
}

test('Alt+M saves a YouTube comment as reading and falls back to video without a selection', async ({
  extension, staticServer, fakeServer,
}) => {
  const { page, video, url, videoId } = await openCommentVideo(extension, staticServer);

  const term = await selectText(page.locator('#comments em'));
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer)).toMatchObject([{
    kind: 'reading', term: 'selected phrase', text: 'The selected phrase fits here.',
    url, title: 'Subtitle Tutor test video', lang: 'en', videoId: 'yt:' + videoId, source: 'selection',
  }]);
  expect(await page.evaluate(() => getSelection().toString())).toBe(term);
  expect(await page.evaluate(() => window.markLineRequests)).toEqual([]);

  await page.evaluate(() => getSelection().removeAllRanges());
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer).map(({ kind }) => kind)).toEqual(['reading', 'video']);
  await expect.poll(() => page.evaluate(() => window.markLineRequests.length)).toBe(1);
  expect(savedMarks(fakeServer)[1]).toMatchObject({ kind: 'video', videoId: 'yt:' + videoId, url });

  await selectText(page.locator('#controls'));
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer).map(({ kind }) => kind)).toEqual(['reading', 'video', 'video']);
  expect(await page.evaluate(() => window.pauseCount)).toBe(0);
  expect(await video.evaluate((element) => element.paused)).toBe(false);
  expect(await page.evaluate(() => getSelection().toString())).toBe('Player settings');
});

test('the Chrome mark command saves an article selection and ignores an empty one', async ({
  extension, staticServer, fakeServer,
}) => {
  const url = staticServer.url + '/article.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html lang="en-GB"><title>Article</title><p>First line. This is <b>the phrase</b> we want. Last line.</p></html>',
  }));
  await page.goto(url);
  async function markCommand() {
    return extension.sw.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
      return chrome.tabs.sendMessage(tab.id, { type: 'mark:make' }, { frameId: 0 });
    }, url);
  }
  await selectText(page.locator('b'));
  await expect.poll(() => markCommand().catch(() => null)).toMatchObject({ ok: true });
  await expect.poll(() => savedMarks(fakeServer)).toEqual([{
    kind: 'reading', term: 'the phrase', text: 'This is the phrase we want.',
    url, title: 'Article', lang: 'en', source: 'selection', clientId: expect.any(String),
  }]);

  await page.evaluate(() => getSelection().removeAllRanges());
  expect(await markCommand()).toBeUndefined();
  expect(savedMarks(fakeServer)).toHaveLength(1);
});

test('the watch queue receives focused English reading even when the tab is muted', async ({
  extension, staticServer, fakeServer,
}) => {
  const url = staticServer.url + '/article.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<title>Article</title><p>This is the article, and we can read all of it on the page.</p>',
  }));
  await page.goto(url);
  const tabId = await extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    await chrome.tabs.update(tab.id, { muted: true });
    return tab.id;
  }, url);
  await expect.poll(() => extension.sw.evaluate(async (tabId) => {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId }, func: () => window.__subtitleTutorCS === true,
    });
    return result;
  }, tabId)).toBe(true);

  const items = () => fakeServer.requests.filter(({ path, status }) => path === '/journal/watch' && status === 200)
    .flatMap(({ body }) => body.items);
  const flush = () => extension.sw.evaluate(() => globalThis.__stFlushWatch());
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hasFocus() && !document.hidden)).toBe(true);
  await page.locator('p').hover();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => {
    await flush();
    return items();
  }, { timeout: 22_000 }).toMatchObject([{
    kind: 'reading', site: '127.0.0.1', channelId: '127.0.0.1', channel: '127.0.0.1',
    title: 'Article', lang: 'en', seconds: expect.any(Number),
  }]);
  expect(items()[0].seconds).toBeGreaterThan(0);
});

test('a selection scrolled out of view or hidden by fullscreen does not take over a video mark', async ({
  extension, staticServer, fakeServer,
}) => {
  const { page, videoId } = await openCommentVideo(extension, staticServer);
  await page.evaluate(() => {
    document.getElementById('comments').before(Object.assign(document.createElement('div'), { id: 'spacer' }));
    document.getElementById('spacer').style.height = '3000px';
    // A fullscreen wrapper holding the player and a side note (like a theater view with chat).
    const wrapper = Object.assign(document.createElement('div'), { id: 'watch' });
    const player = document.getElementById('movie_player');
    player.before(wrapper);
    wrapper.append(player);
    wrapper.insertAdjacentHTML('beforeend', '<p id="side">The side note is here for you.</p>' +
      '<button id="full" onclick="this.parentElement.requestFullscreen()">Full</button>');
  });
  const kinds = () => savedMarks(fakeServer).map(({ kind }) => kind);

  // Visible selection: a reading mark.
  await page.locator('#comments em').scrollIntoViewIfNeeded();
  await selectText(page.locator('#comments em'));
  await page.keyboard.press('Alt+m');
  await expect.poll(kinds).toEqual(['reading']);

  // The same selection scrolled out of view: the usual video mark.
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => getSelection().toString())).toBe('selected phrase');
  await page.keyboard.press('Alt+m');
  await expect.poll(kinds).toEqual(['reading', 'video']);
  expect(savedMarks(fakeServer)[1]).toMatchObject({ kind: 'video', videoId: 'yt:' + videoId });

  // Any selection while fullscreen, even one inside the fullscreen element: the usual video mark.
  // (Text outside the fullscreen element already has an empty selection string in Chrome.)
  await page.locator('#full').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('watch');
  expect(await selectText(page.locator('#side'))).toBe('The side note is here for you.');
  await page.keyboard.press('Alt+m');
  await expect.poll(kinds).toEqual(['reading', 'video', 'video']);
});

test('a selection in an iframe without a video saves a reading mark', async ({
  extension, staticServer, fakeServer,
}) => {
  const url = staticServer.url + '/host.html';
  const chatUrl = staticServer.url + '/chat.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html lang="en"><title>Host</title><p>Host page.</p><iframe src="/chat.html" width="600" height="200"></iframe></html>',
  }));
  await page.route(chatUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html lang="ru"><title>Chat</title><p id="msg">Hello there. I think <b>the answer</b> is in the video. Bye.</p></html>',
  }));
  await page.goto(url);
  const frame = page.frameLocator('iframe');
  await expect.poll(() => page.frames().length === 2 && contentScriptsReady(extension, url)).toBe(true);
  await frame.locator('#msg').click();
  await frame.locator('b').evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.keyboard.press('Alt+m');
  await expect.poll(() => savedMarks(fakeServer)).toMatchObject([{
    kind: 'reading', term: 'the answer', text: 'I think the answer is in the video.', url: chatUrl, lang: 'en',
    source: 'selection',
  }]);
});

test('a Cyrillic page that declares lang=en is not counted as reading time', async ({
  extension, staticServer, fakeServer,
}) => {
  const russianUrl = staticServer.url + '/russian.html';
  const englishUrl = staticServer.url + '/english.html';
  const page = await extension.context.newPage();
  await page.route(russianUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html lang="en"><title>Russian</title><p>' +
      'Это обычная статья на русском языке, и её можно читать целиком на этой странице. '.repeat(5) + '</p></html>',
  }));
  await page.route(englishUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html lang="en"><title>English</title><p>This is the article, and we can read all of it on the page.</p></html>',
  }));
  const ready = async () => await contentScriptsReady(extension, page.url()) &&
    page.evaluate(() => document.hasFocus() && !document.hidden);
  const items = () => fakeServer.requests.filter(({ path, status }) => path === '/journal/watch' && status === 200)
    .flatMap(({ body }) => body.items);
  const flush = () => extension.sw.evaluate(() => globalThis.__stFlushWatch());

  await page.goto(russianUrl);
  await page.bringToFront();
  await expect.poll(ready).toBe(true);
  await page.locator('p').hover();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(2500);
  await page.mouse.move(5, 5);
  // Leaving the page flushes any reading session it had.
  await page.goto(englishUrl);
  await expect.poll(ready).toBe(true);
  await page.locator('p').hover();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => {
    await flush();
    return items().map(({ title }) => title);
  }, { timeout: 22_000 }).toContain('English');
  expect(items().map(({ title }) => title)).not.toContain('Russian');
});
