// Opt-in end-to-end check against the REAL server (Whisper on GPU), not the fake one.
// Run: $env:ST_E2E_REAL='1'; npx playwright test tests/real-server.spec.js
const path = require('node:path');
const { expect, test } = require('@playwright/test');
const { launchWithExtension, startStaticServer } = require('./helpers');
const { startServer } = require(path.resolve(__dirname, '../../server/test/helpers/server.js'));

test.skip(process.env.ST_E2E_REAL !== '1', 'set ST_E2E_REAL=1 to run against the real server');
test.setTimeout(240_000);

const children = (node) => node.children || [];
const text = (node) => (node.nodeType === 3 ? node.nodeValue : children(node).map(text).join(''));
const hasAttr = (node, name) => node.attributes?.filter((_, i) => i % 2 === 0).includes(name);
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
}

test('Alt+C on a local MSE video shows real Whisper lines over the video', async () => {
  const server = await startServer({ env: { ST_SKIP_AUTOTUNE: '1' } });
  const pages = await startStaticServer();
  const extension = await launchWithExtension();
  try {
    await extension.sw.evaluate(async (url) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, server: url } });
    }, server.url);
    const page = await extension.context.newPage();
    await page.goto(pages.url + '/video.html?chunked=1'); // pieces cut anywhere, as on YouTube
    await page.evaluate(() => window.videoReady);
    const video = page.locator('video');
    await video.evaluate((v) => v.play());
    await page.waitForTimeout(1500);
    await page.keyboard.press('Alt+c');

    const cdp = await extension.context.newCDPSession(page);
    await cdp.send('DOM.enable');
    const seen = new Set();
    await expect.poll(async () => {
      const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
      const host = find(root, (node) => hasAttr(node, 'data-st-subs-overlay'));
      const shown = host && !hasAttr(host, 'hidden') ? text(host.shadowRoots[0]).trim() : '';
      if (shown) seen.add(shown);
      return [...seen].join(' | ').toLowerCase();
    }, { timeout: 120_000, intervals: [500] }).toMatch(/fox|lazy dog|speech recognizer/);
    console.log('overlay lines seen:', [...seen]);
  } finally {
    await extension.close();
    await pages.close();
    await server.stop();
  }
});
