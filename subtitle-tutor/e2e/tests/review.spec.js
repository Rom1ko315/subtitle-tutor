const { expect } = require('@playwright/test');
const { openVideo, test } = require('./helpers');

test('«▶ сцена» in the review seeks the already open video tab without pausing it', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  const { page, video } = await openVideo(extension, url);
  await video.evaluate((v) => {
    v.muted = true;
    v.loop = true;
    return v.play();
  });
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(2.5);

  fakeServer.setReviewReply({
    id: 1, created_at: new Date().toISOString(), ms: 1200,
    items: [{
      mark_id: 7, kind: 'meaning', term: 'that ship has sailed', meaning: 'Поздно, шанс упущен.', example: 'Sorry, that ship has sailed.',
      line: 'Honestly, that ship has sailed.', next: 'Yeah, the deadline was last week.', url, t: 4, title: 'Test video',
      previous: { context: 'That ship sailed long ago.', title: 'Older video', url: 'https://example.com/older', t: 40 },
    }],
    compact: [
      { mark_id: 9, line: 'It is a long story.', term: 'long story', url, t: 3, title: 'Test video' },
      { mark_id: 10, line: 'A page line.', term: '', url: 'https://example.com/page', t: null, title: 'Page' },
    ],
    blind: [{ mark_id: 8, url, t: 5, title: 'Test video' }],
    recommendations: [
      { type: 'video', text: 'ещё один выпуск Test channel', reason: 'ты 3 дня из последних 60 возвращался к Test channel' },
      { type: 'rest', text: 'русский вечер', reason: '' },
    ],
  });
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await panel.locator('#btnReview').click();
  const item = panel.locator('#review .review-item');
  await expect(item).toHaveCount(1);
  await expect(item.locator('.review-line')).toHaveText('«Honestly, that ship has sailed.»');
  await expect(item.locator('.review-next')).toHaveText('Yeah, the deadline was last week.');
  await expect(item.locator('.review-previous')).toContainText('Раньше: «That ship sailed long ago.» — Older video');
  await expect(panel.locator('#review .review-compact')).toHaveCount(2);
  await expect(panel.locator('#review .review-compact').nth(0)).toContainText('«It is a long story.» — long story');
  await expect(panel.locator('#review .review-compact').nth(0).locator('.review-scene')).toHaveCount(1);
  await expect(panel.locator('#review .review-compact').nth(1)).toHaveText('«A page line.»');
  await expect(panel.locator('#review .review-blind')).toHaveText('▶ сцена — Test video, 0:05');
  await expect(panel.locator('#review .review-rec')).toHaveText([
    'ещё один выпуск Test channel — ты 3 дня из последних 60 возвращался к Test channel', 'русский вечер', 'своё',
  ]);
  // No counters anywhere in the review.
  await expect(panel.locator('#review')).not.toContainText(/\d+\s*(меток|метки|пункт)/);

  const tabsBefore = await extension.sw.evaluate(async () => (await chrome.tabs.query({})).length);
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(2.5);
  await item.locator('.review-scene').first().click();
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeLessThan(2.4);
  const state = await video.evaluate((v) => ({ time: v.currentTime, paused: v.paused }));
  expect(state.time).toBeGreaterThanOrEqual(1);
  expect(state.paused).toBe(false);
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(state.time + 0.3);
  expect(await extension.sw.evaluate(async () => (await chrome.tabs.query({})).length)).toBe(tabsBefore);

  // A paused video starts playing from the scene.
  await video.evaluate((v) => v.pause());
  await panel.locator('#review .review-blind .review-scene').click();
  await expect.poll(() => video.evaluate((v) => !v.paused)).toBe(true);
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(2);
  expect(fakeServer.requests.filter((r) => r.path === '/review/run')).toHaveLength(1);
  await page.close();
});

test('the review shows one line for no new marks and re-displays the last review', async ({ extension, fakeServer }) => {
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  fakeServer.setReviewReply({ waiting: true });
  await panel.locator('#btnReview').click();
  await expect(panel.locator('#reviewBody')).toHaveText('Метки ещё обрабатываются — нажми «Разбор» через полминуты.');
  await panel.locator('#reviewClose').click();
  fakeServer.setReviewReply({ empty: true });
  await panel.locator('#btnReview').click();
  await expect(panel.locator('#reviewBody')).toHaveText('Нет новых меток.');
  await panel.locator('#reviewClose').click();
  await expect(panel.locator('#review')).toBeHidden();

  fakeServer.setReviewReply({ id: 2, created_at: new Date().toISOString(), ms: 900, items: [], blind: [], recommendations: [
    { type: 'rest', text: 'русский вечер', reason: '' }, { type: 'video', text: 'ещё одно видео на английском', reason: '' },
  ] });
  await panel.locator('#btnReview').click();
  await expect(panel.locator('#review .review-rec')).toHaveCount(3);
  fakeServer.setReviewReply({ empty: true });
  await panel.locator('#reviewClose').click();
  await panel.locator('#btnReview').click();
  await expect(panel.locator('#reviewBody h3').first()).toHaveText('Прошлый разбор');
  await expect(panel.locator('#review .review-rec')).toHaveText(['русский вечер', 'ещё одно видео на английском', 'своё']);
});

test('«▶ сцена» of a local-file mark seeks the open player tab, else reopens the player; unopenable urls hide the button', async ({ extension, fakeServer }) => {
  const playerUrl = 'chrome-extension://' + extension.extId + '/player.html?h=abc123';
  const player = await extension.context.newPage();
  await player.goto(playerUrl);
  await player.evaluate(() => {
    window.sceneCommands = [];
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'player:cmd') window.sceneCommands.push({ cmd: message.cmd, value: message.value });
    });
  });
  const scene = (mark_id, url, t) => ({ mark_id, kind: 'meaning', term: 'term ' + mark_id, meaning: 'смысл', line: 'Line ' + mark_id, next: '', url, t, title: 'Local file' });
  fakeServer.setReviewReply({
    id: 3, created_at: new Date().toISOString(), ms: 500,
    items: [scene(1, playerUrl, 12), scene(2, 'chrome-extension://' + extension.extId + '/player.html?h=missing', 20), scene(3, 'ftp://example.com/clip', 5)],
    blind: [{ mark_id: 4, url: 'https://example.com/article', t: null, title: 'Article' }],
    recommendations: [{ type: 'rest', text: 'русский вечер', reason: '' }, { type: 'video', text: 'ещё одно видео на английском', reason: '' }],
  });
  const panel = await extension.context.newPage();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await panel.locator('#btnReview').click();
  const items = panel.locator('#review .review-item');
  await expect(items).toHaveCount(3);
  await expect(panel.locator('#review .review-blind')).toHaveText('метка без текста — Article');
  await expect(panel.locator('#review .review-blind button')).toHaveCount(0);

  const tabs = () => extension.sw.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.url));
  const before = await tabs();
  await items.nth(0).locator('.review-scene').click();
  await expect.poll(() => player.evaluate(() => window.sceneCommands)).toEqual([{ cmd: 'seekTo', value: 9 }, { cmd: 'play' }]);
  expect(await tabs()).toEqual(before);

  await items.nth(1).locator('.review-scene').click();
  await expect.poll(tabs).toContain('chrome-extension://' + extension.extId + '/player.html?h=missing');

  const unopenable = items.nth(2).locator('.review-scene');
  await unopenable.click();
  await expect(unopenable).toBeHidden();
  expect((await tabs()).some((url) => url.startsWith('ftp:'))).toBe(false);
});
