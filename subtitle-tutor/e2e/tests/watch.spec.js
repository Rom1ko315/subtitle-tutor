const { setTimeout: delay } = require('node:timers/promises');
const { expect } = require('@playwright/test');
const { test } = require('./helpers');

test('watch journal counts audible playback and excludes paused and muted time', async ({
  extension, staticServer, fakeServer,
}) => {
  const { context, sw } = extension;
  const page = await context.newPage();
  await page.goto(staticServer.url + '/video.html');
  await page.evaluate(() => window.videoReady);
  const video = page.locator('video');
  await expect.poll(() => sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return false;
    const reply = await chrome.tabs.sendMessage(tab.id, { type: 'cmd', cmd: 'state' }, { frameId: 0 });
    return reply?.ok;
  }, page.url()).catch(() => false)).toBe(true);
  const watchItems = () => fakeServer.requests
    .filter(({ method, path, body }) => method === 'POST' && path === '/journal/watch' && body)
    .flatMap(({ body }) => body.items);
  const totalSeconds = () => watchItems().reduce((sum, item) => sum + item.seconds, 0);
  const flush = () => sw.evaluate(() => globalThis.__stFlushWatch());

  await video.evaluate((element) => element.play());
  await expect.poll(() => video.evaluate((element) => element.currentTime), { timeout: 15_000 }).toBeGreaterThanOrEqual(8);
  const audibleTime = await video.evaluate((element) => {
    element.pause();
    return element.currentTime;
  });
  await expect.poll(async () => {
    await flush();
    return Math.abs(totalSeconds() - audibleTime);
  }).toBeLessThanOrEqual(2);
  expect(watchItems()).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'video', site: '127.0.0.1', lang: 'en' }),
  ]));
  const baseline = totalSeconds();

  await delay(5000);
  // Drain any content-side accumulation at the end of the paused interval.
  await video.evaluate((element) => element.dispatchEvent(new Event('pause')));
  const assertUnchanged = async () => {
    // Allow the content script's asynchronous enqueue to reach the worker.
    for (let attempt = 0; attempt < 4; attempt++) {
      await delay(250);
      await flush();
      expect(totalSeconds()).toBe(baseline);
    }
  };
  await assertUnchanged();

  const mutedStart = await video.evaluate(async (element) => {
    element.muted = true;
    const start = element.currentTime;
    await element.play();
    return start;
  });
  await expect.poll(() => video.evaluate((element) => element.currentTime), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(mutedStart + 5);
  await video.evaluate((element) => element.pause());
  await assertUnchanged();
});
