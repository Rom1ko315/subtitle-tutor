const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const { test } = require('./helpers');

const attribute = (node, name) => node.attributes?.filter((_, i) => i % 2 === 0).includes(name);
const children = (node) => node.children || [];
const text = (node) => node.nodeType === 3 ? node.nodeValue : children(node).map(text).join('');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
}

async function readOverlay(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const host = find(root, (node) => attribute(node, 'data-st-subs-overlay'));
  if (!host) return { cue: '', translation: '' };
  const shadow = host.shadowRoots[0];
  const part = (name) => find(shadow, (node) => node.attributes?.includes(name));
  const visible = (el) => attribute(host, 'hidden') || attribute(el, 'hidden') ? '' : text(el);
  return {
    cue: visible(part('line') || part('line with-translation')),
    translation: visible(part('translation')),
    mode: shadow.shadowRootType,
    hasWordButton: !!find(shadow, (node) => node.nodeName === 'BUTTON' && attribute(node, 'data-word')),
  };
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

test('Alt+C streams without the panel and selects the cue at the video clock', async ({ extension, staticServer, fakeServer }) => {
  const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  const byPath = (path) => fakeServer.requests.filter((r) => r.path === path && r.body);
  const push = () => byPath('/stream/push');

  await page.evaluate(() => document.body.append(document.createElement('input')));
  await page.locator('input').focus();
  await page.keyboard.press('Alt+c');
  expect(push()).toHaveLength(0);
  await page.locator('input').evaluate((input) => input.remove());
  await page.keyboard.press('Alt+c');
  await expect.poll(() => push().length).toBeGreaterThan(0);
  const videoId = push()[0].body.videoId;
  expect(push()[0].body.mime).toContain('audio/webm');
  expect(push()[0].body.data.length).toBeGreaterThan(0);
  await expect.poll(() => byPath('/stream/tick').some((r) => r.body.videoId === videoId && r.body.paused)).toBe(true);

  async function expectCueDuring(index, start, end) {
    await expect.poll(async () => {
      const { cue } = await readOverlay(cdp);
      const t = await video.evaluate((v) => v.currentTime);
      return t >= start && t <= end && cue === streamLines[index].text;
    }, { intervals: [100], timeout: 8000 }).toBe(true);
  }

  await video.evaluate((v) => v.play());
  await expectCueDuring(0, 1.2, 3.3);
  await video.evaluate((v) => {
    v.pause();
    v.playbackRate = 1.25;
  });
  await seek(video, 3.8);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '', mode: 'closed' });
  await video.evaluate((v) => v.play());
  await expectCueDuring(1, 4.2, 5.9);
  await expect.poll(() => byPath('/stream/tick').some((r) => r.body.rate === 1.25 && !r.body.paused)).toBe(true);

  await video.evaluate((v) => v.pause());
  expect(await seek(video, 2)).toBeCloseTo(2);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, mode: 'closed', hasWordButton: true });
  expect(await page.locator('[data-st-subs-overlay]').evaluate((host) => host.shadowRoot)).toBeNull();
  const { caption, player } = await video.evaluate((v) => {
    const rect = (el) => {
      const { left, right, bottom } = el.getBoundingClientRect();
      return { left, right, bottom };
    };
    return {
      caption: rect(document.querySelector('[data-st-subs-overlay]')),
      player: rect(v),
    };
  });
  expect(caption.left).toBeCloseTo(player.left, 0);
  expect(caption.right).toBeCloseTo(player.right, 0);
  expect(player.bottom - caption.bottom).toBeCloseTo(36, 0);

  await video.evaluate((v) => document.addEventListener('click', () => v.requestFullscreen(), { once: true }));
  await page.mouse.click(680, 25);
  await expect.poll(() => video.evaluate((v) => {
    const host = v.querySelector('[data-st-subs-overlay]');
    return document.fullscreenElement === v && host?.matches(':popover-open');
  })).toBe(true);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text });
  await page.evaluate(() => document.exitFullscreen());

  await page.keyboard.press('Alt+t');
  await expect.poll(() => byPath('/translate/lines').at(-1)?.body).toEqual({ lines: streamLines.map((l) => l.text), from: 'en', to: 'ru' });
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: 'Test translation' });
  await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });

  fakeServer.dropStream(videoId);
  await expect.poll(() => push().filter((r) => r.body.videoId === videoId).length, { timeout: 8000 }).toBeGreaterThan(1);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => byPath('/stream/stop').map((r) => r.body.videoId)).toContain(videoId);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '' });
  expect(await extension.sw.evaluate(async () => (await chrome.storage.local.get('subsByChannel')).subsByChannel))
    .toMatchObject({ '127.0.0.1': false });
});

test('the site preference starts the next video and navigation stops the previous stream', async ({ extension, staticServer, fakeServer }) => {
  const { page } = await openVideo(extension, staticServer.url + '/video.html');
  const idsFor = (path) => fakeServer.requests.filter((r) => r.path === path && r.body).map((r) => r.body.videoId);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => idsFor('/stream/push').length).toBeGreaterThan(0);
  const first = idsFor('/stream/push')[0];
  await page.goto(staticServer.url + '/video.html?next=1');
  await page.evaluate(() => window.videoReady);
  await expect.poll(() => idsFor('/stream/stop')).toContain(first);
  await expect.poll(() => idsFor('/stream/push').find((id) => id !== first)).toBeTruthy();
  const next = idsFor('/stream/push').find((id) => id !== first);
  await page.close();
  await expect.poll(() => idsFor('/stream/stop')).toContain(next);
});

test('replacing MediaSource keeps the ASR job and forwards audio from the new buffer', async ({ extension, staticServer, fakeServer }) => {
  const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
  const pushes = () => fakeServer.requests.filter((r) => r.path === '/stream/push' && r.body).map((r) => r.body);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => pushes().length).toBeGreaterThan(0);
  const first = pushes()[0];
  const initialSrc = await video.evaluate((v) => v.currentSrc);

  await page.evaluate(() => window.replaceVideoSource());
  await expect.poll(() => video.evaluate((v) => v.currentSrc)).not.toBe(initialSrc);
  await expect.poll(() => pushes().find((push) => push.sb !== first.sb)?.videoId).toBe(first.videoId);
  expect(new Set(pushes().map((push) => push.videoId))).toEqual(new Set([first.videoId]));
  expect(fakeServer.requests.filter((r) => r.path === '/stream/stop')).toHaveLength(0);
});

test('an unchanged iframe resumes ASR after its tab changes URL', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/wrapper.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<iframe width="680" height="400" src="/video.html"></iframe>',
  }));
  await page.goto(url);
  const video = page.frameLocator('iframe').locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate(() => new Promise((resolve) => {
    window.addEventListener('message', function selected(event) {
      if (event.source !== window.top || event.data?.__subtitleTutor !== 'subs-owner' || !event.data.selected) return;
      window.removeEventListener('message', selected);
      resolve();
    });
  }));
  await video.focus();
  await page.keyboard.press('Alt+c');
  const idsFor = (path) => fakeServer.requests.filter((r) => r.path === path && r.body).map((r) => r.body.videoId);
  await expect.poll(() => idsFor('/stream/push').length).toBeGreaterThan(0);
  const first = idsFor('/stream/push')[0];

  await page.evaluate(() => history.pushState({}, '', '?next=1'));
  await expect.poll(() => idsFor('/stream/stop')).toContain(first);
  await expect.poll(() => idsFor('/stream/push').some((id) => id !== first)).toBe(true);
});

test('opening the panel consumes lines from the existing overlay session', async ({ extension, staticServer, fakeServer }) => {
  const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
  await page.keyboard.press('Alt+c');
  await seek(video, 2);
  const ticks = () => fakeServer.requests.filter((r) => r.path === '/stream/tick' && r.body);
  await expect.poll(() => ticks().at(-1)?.body.since).toBe(streamLines.length);
  const panel = await extension.context.newPage();
  await page.bringToFront();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await expect(panel.locator('#subline')).toContainText(streamLines[0].text);
  const asr = panel.locator('#btnAsr');
  await asr.click();
  await expect(asr).toHaveText('Остановить распознавание');
  await asr.click();
  await expect(asr).toHaveText('Распознавать звук вкладки');
  expect(new Set(ticks().map((r) => r.body.videoId)).size).toBe(1);
  expect(fakeServer.requests.filter((r) => r.path === '/stream/stop')).toHaveLength(0);
});
