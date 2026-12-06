const { expect } = require('@playwright/test');
const { test } = require('./helpers');

test('extension worker starts and the local video plays in both modes', async ({ extension, staticServer }) => {
  const { context, sw, extId } = extension;
  expect(sw.url()).toBe(`chrome-extension://${extId}/background.js`);
  expect(extId).toBe('kpamggeaafblehkjokfphbglobgbgbgm');
  expect(await sw.evaluate(() => chrome.runtime.id)).toBe(extId);

  const page = await context.newPage();
  await page.addInitScript(() => {
    window.addEventListener('message', ({ data }) => {
      if (data?.__stMse === 'frag') {
        window.mseFragment = { mime: data.mime, size: data.data.byteLength, src: data.src };
      }
    });
  });
  const video = page.locator('video');

  for (const suffix of ['', '?plain=1']) {
    await page.goto(staticServer.url + '/video.html' + suffix);
    await page.evaluate(() => window.videoReady);
    await video.evaluate((element) => element.play());
    await expect.poll(() => video.evaluate((element) => element.currentTime)).toBeGreaterThan(0.5);
    const src = await video.evaluate((element) => element.currentSrc);
    if (suffix) {
      expect(src).toBe(staticServer.url + '/media/en-short.webm');
    } else {
      expect(src).toMatch(/^blob:/);
      await page.evaluate(() => window.postMessage({ __stMse: 'on' }, '*'));
      await expect.poll(() => page.evaluate(() => window.mseFragment))
        .toEqual({ mime: 'audio/webm; codecs="opus"', size: expect.any(Number), src });
    }
  }
});
