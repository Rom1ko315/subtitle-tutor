const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const { openVideo, readOverlay, seek, test } = require('./helpers');

const savedMarks = (fakeServer) => fakeServer.requests.filter((r) =>
  r.path === '/marks' && r.method === 'POST' && r.body);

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
