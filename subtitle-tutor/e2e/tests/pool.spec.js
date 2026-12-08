const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const { openVideo, readOverlay, seek, test } = require('./helpers');

const poolRows = (url) => [
  { id: 1, term: 'brown fox', context: 'A brown fox again.', url, t: 5, last_mark_at: '2026-12-01T10:00:00.000Z', retired_at: null },
  { id: 2, term: 'jump', context: 'Jump!', url: null, t: null, last_mark_at: '2026-11-20T10:00:00.000Z', retired_at: null },
  { id: 3, term: 'lazy', context: 'So lazy.', url: null, t: null, last_mark_at: '2026-11-01T10:00:00.000Z', retired_at: '2026-11-30T10:00:00.000Z' },
];

// Computed style of the first pool piece inside the closed overlay shadow root.
async function poolStyle(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (node) => {
    const attrs = node.attributes || [];
    if (attrs.some((value, i) => i % 2 === 0 && value === 'data-pool')) return node;
    for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) {
      const hit = find(child);
      if (hit) return hit;
    }
    return null;
  };
  const node = find(root);
  const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: node.backendNodeId });
  const { result } = await cdp.send('Runtime.callFunctionOn', {
    objectId: object.objectId, returnByValue: true,
    functionDeclaration: 'function () { const s = getComputedStyle(this); return { style: s.textDecorationStyle, line: s.textDecorationLine, color: s.textDecorationColor, text: s.color, background: s.backgroundColor, thickness: s.textDecorationThickness }; }',
  });
  return result.value;
}

async function startOverlay(extension, staticServer) {
  const opened = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(opened.page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await opened.page.keyboard.press('Alt+c');
  await seek(opened.video, 2);
  await expect.poll(() => readOverlay(cdp).then((o) => o.cue), { timeout: 10_000 }).toBe(streamLines[0].text);
  return { ...opened, cdp };
}

const seenItems = (fakeServer) => fakeServer.requests.filter((r) => r.path === '/pool/seen').flatMap((r) => r.body.items);

test('an overlay line with an active pool term is dotted-underlined in the text colour and reported once', async ({ extension, staticServer, fakeServer }) => {
  fakeServer.setPool(poolRows(staticServer.url + '/video.html'));
  const { video, cdp } = await startOverlay(extension, staticServer);
  // «lazy» is retired: the background asks for active terms only.
  await expect.poll(() => readOverlay(cdp).then((o) => o.pool)).toEqual(['brown fox', 'jumps']);
  expect((await readOverlay(cdp)).hasWordButton).toBe(true);
  const style = await poolStyle(cdp);
  expect(style).toMatchObject({ style: 'dotted', line: 'underline' });
  expect(style.color).toBe(style.text);
  expect(style.background).toBe('rgba(0, 0, 0, 0)');
  // max(1px, .06em): thin, but still visible on a big fullscreen font.
  expect(parseFloat(style.thickness)).toBeGreaterThan(1);
  expect(fakeServer.requests.filter((r) => r.path === '/pool').every((r) => r.method === 'GET')).toBe(true);

  // The same line shown again on this page is not reported again.
  await seek(video, 4.5);
  await expect.poll(() => readOverlay(cdp).then((o) => o.cue)).toBe(streamLines[1].text);
  expect((await readOverlay(cdp)).pool).toEqual([]);
  await seek(video, 2);
  await expect.poll(() => readOverlay(cdp).then((o) => o.pool)).toEqual(['brown fox', 'jumps']);
  await expect.poll(async () => {
    await extension.sw.evaluate(() => globalThis.__stFlushPoolSeen());
    return seenItems(fakeServer);
  }).toEqual([{ terms: ['brown fox', 'jump'], line: streamLines[0].text }]);
  await extension.sw.evaluate(() => globalThis.__stFlushPoolSeen());
  expect(seenItems(fakeServer)).toHaveLength(1);
});

test('a word looked up in the overlay is underlined within seconds, not after the 5-minute cache', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  fakeServer.setPool(poolRows(url));
  const { page, cdp } = await startOverlay(extension, staticServer);
  await expect.poll(() => readOverlay(cdp).then((o) => o.pool)).toEqual(['brown fox', 'jumps']);
  const activeLoads = fakeServer.requests.filter((r) => r.path === '/pool' && r.query?.active === '1').length;

  // The server adds the looked-up word to the pool (a word mark); click «quick» in the overlay.
  fakeServer.setPool([{ id: 9, term: 'quick', context: streamLines[0].text, url, t: 2, retired_at: null }, ...poolRows(url)]);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (node) => {
    const attrs = node.attributes || [];
    if (node.nodeName === 'BUTTON' && attrs[attrs.indexOf('data-word') + 1] === 'quick') return node;
    for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) {
      const hit = find(child);
      if (hit) return hit;
    }
    return null;
  };
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: find(root).backendNodeId });
  const [x1, y1, , , x3, y3] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
  await expect.poll(() => fakeServer.requests.filter((r) => r.path === '/dictionary').map((r) => r.body.word)).toEqual(['quick']);
  await expect.poll(() => readOverlay(cdp).then((o) => o.pool), { timeout: 8000 }).toEqual(['quick', 'brown fox', 'jumps']);
  expect(fakeServer.requests.filter((r) => r.path === '/pool' && r.query?.active === '1').length).toBeGreaterThan(activeLoads);
});

test('features.poolHighlight:false shows no underline and fetches no terms', async ({ extension, staticServer, fakeServer }) => {
  fakeServer.setFeatures({ poolHighlight: false });
  fakeServer.setPool(poolRows(staticServer.url + '/video.html'));
  const { page, cdp } = await startOverlay(extension, staticServer);
  await expect.poll(() => fakeServer.requests.some((r) => r.path === '/settings')).toBe(true);
  await page.waitForTimeout(1500);
  expect(await readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, pool: [], hasWordButton: true });
  expect(fakeServer.requests.filter((r) => r.path === '/pool' || r.path === '/pool/seen')).toEqual([]);
});

test('the «Пул» list is collapsed in the settings and opens own scenes', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const { video } = await openVideo(extension, url);
  await video.evaluate((v) => { v.muted = true; });
  fakeServer.setPool(poolRows(url));
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await panel.locator('#btnSettings').click();
  const list = panel.locator('#poolList');
  await expect(list).toBeVisible();
  expect(await list.evaluate((details) => details.open)).toBe(false);
  await expect(list.locator('summary')).toHaveText('Пул');
  // The panel's highlight list is the active one; the full list loads only when opened.
  const fullList = () => fakeServer.requests.filter((r) => r.path === '/pool' && r.query?.active !== '1');
  expect(fullList()).toEqual([]);

  await list.locator('summary').click();
  await expect(list.locator('.pool-hint')).toHaveText('Выражения из твоих меток подчёркиваются пунктиром, когда встречаются снова; после 8 встреч перестают.');
  const rows = list.locator('.pool-row');
  await expect(rows).toHaveCount(3);
  // The 100 newest, in a box that scrolls instead of growing.
  expect(fullList().map((r) => r.query)).toEqual([{ limit: '100' }]);
  expect(await panel.locator('#poolItems').evaluate((box) => {
    const style = getComputedStyle(box);
    return style.overflowY === 'auto' && Math.abs(parseFloat(style.maxHeight) - innerHeight * 0.4) < 1;
  })).toBe(true);
  await expect(rows.nth(0).locator('.pool-term')).toHaveText('brown fox');
  await expect(rows.nth(0).locator('.pool-context')).toHaveText('«A brown fox again.»');
  await expect(rows.nth(0).locator('.pool-date')).toHaveText(new Date('2026-12-01T10:00:00.000Z').toLocaleDateString('ru'));
  await expect(rows.nth(1).locator('button')).toHaveCount(0);
  // No statuses and no counts: the retired row looks like the others.
  await expect(rows.nth(2)).toHaveText(/^lazy/);
  await expect(list).not.toContainText(/retired|на повтор|не разобран|\d+\s*(терм|выраж|слов)/i);

  await rows.nth(0).locator('.pool-scene').click();
  await expect.poll(() => video.evaluate((v) => !v.paused && v.currentTime >= 2)).toBe(true);
});

test('a finished review refreshes the cached active terms at once', async ({ extension, fakeServer }) => {
  const activeLoads = () => fakeServer.requests.filter((r) => r.path === '/pool' && r.query?.active === '1').length;
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await expect.poll(activeLoads).toBe(1);
  // Within the 5-minute cache another reader gets the cached list.
  await panel.reload();
  await panel.waitForTimeout(500);
  expect(activeLoads()).toBe(1);
  fakeServer.setReviewReply({
    id: 1, created_at: new Date().toISOString(), ms: 100, blind: [],
    items: [{ mark_id: 1, kind: 'meaning', term: 'long shot', meaning: 'маловероятно', line: 'It is a long shot.', next: '', url: null, t: null }],
    recommendations: [{ type: 'rest', text: 'русский вечер', reason: '' }],
  });
  await panel.locator('#btnReview').click();
  await expect(panel.locator('#review .review-item')).toHaveCount(1);
  await expect.poll(activeLoads).toBe(2);
});

test('clicking an underlined word in the panel transcript keeps the dictionary open and refreshes the terms', async ({ extension, fakeServer }) => {
  const activeLoads = () => fakeServer.requests.filter((r) => r.path === '/pool' && r.query?.active === '1').length;
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await expect(panel.locator('#subline .ln.empty')).toHaveCount(1);
  await expect.poll(activeLoads).toBe(1);
  // A transcript line as drawPane renders it: the underlined part is a span inside the word.
  await panel.evaluate(() => {
    const line = document.createElement('div');
    line.className = 'ln';
    line.dataset.text = 'The brown fox jumps.';
    line.dataset.cue = JSON.stringify([1, 'yt:abc', 'youtube', 0, 1, 'The brown fox jumps.', '']);
    line.innerHTML = '<span class="w">The</span> <span class="w"><span class="pool">brown</span></span>';
    document.getElementById('subline').append(line);
  });
  await panel.locator('#subline .pool').click();
  await expect(panel.locator('#dict')).toBeVisible();
  await expect(panel.locator('#dict')).toContainText('смысл');
  await panel.waitForTimeout(300);
  await expect(panel.locator('#dict')).toBeVisible();
  expect(fakeServer.requests.filter((r) => r.path === '/dictionary').map((r) => r.body.word)).toEqual(['brown']);
  // The looked-up word is a new pool term: the cached list is refreshed at once.
  await expect.poll(activeLoads).toBe(2);
});
