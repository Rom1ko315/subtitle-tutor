const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const { fakeYouTube, openVideo, readOverlay, seek, test, waitForIframeOwner } = require('./helpers');

const russianLines = [
  { start: 1, end: 3.5, text: 'Быстрая лиса прыгает через собаку.', lang: 'ru', seq: 1 },
  { start: 4, end: 6, text: 'Сегодня мы проверяем распознавание.', lang: 'ru', seq: 2 },
];
const linesFor = (lang) => (lang === 'ru' ? russianLines : streamLines);
const translated = (lang, text) => (lang === 'ru' ? 'EN: ' : 'RU: ') + text;
const CHOOSE = 'Включи «Оригинал» или «Перевод» в панели или Alt+T';

const storedDisplay = (extension) => extension.sw.evaluate(async () => (await chrome.storage.local.get('display')).display);
const seedDisplay = (extension, display) => extension.sw.evaluate((display) => chrome.storage.local.set({ display }), display);

async function openOverlayPage(extension, staticServer) {
  const opened = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(opened.page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  return { ...opened, cdp };
}

const pushes = (fakeServer) => fakeServer.requests.filter((r) => r.path === '/stream/push' && r.body);

for (const lang of ['en', 'ru']) {
  for (const [orig, trans] of [[true, true], [true, false], [false, true], [false, false]]) {
    test(`${lang} video: «Оригинал» ${orig ? 'on' : 'off'}, «Перевод» ${trans ? 'on' : 'off'}`, async ({
      extension, staticServer, fakeServer,
    }) => {
      const lines = linesFor(lang);
      fakeServer.setStreamLines(lines);
      await seedDisplay(extension, { [lang]: { orig, trans } });
      const { page, video, cdp } = await openOverlayPage(extension, staticServer);
      await seek(video, 2);
      await page.keyboard.press('Alt+c');
      if (!orig && !trans) {
        await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] }).toBe(CHOOSE);
        await expect.poll(() => readOverlay(cdp), { timeout: 4000 }).toMatchObject({ cue: '', translation: '', flash: '' });
        if (lang === 'en') expect(pushes(fakeServer)).toHaveLength(0);
        else await expect.poll(() => fakeServer.requests.some((r) => r.path === '/stream/stop')).toBe(true);
        await page.waitForTimeout(500);
        expect(await readOverlay(cdp)).toMatchObject({ cue: '', translation: '' });
        expect(await storedDisplay(extension)).toEqual({ [lang]: { orig: false, trans: false } });
        return;
      }
      await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
        cue: orig ? lines[0].text : '', translation: trans ? translated(lang, lines[0].text) : '',
      });
      const translations = fakeServer.requests.filter((r) => r.path === '/translate/lines' && r.body);
      if (trans) {
        expect(translations[0].body).toMatchObject({ from: lang, to: lang === 'ru' ? 'en' : 'ru' });
      } else {
        expect(translations).toHaveLength(0);
      }
    });
  }
}

test('Alt+C and Alt+T confirm over the video for a moment; Alt+T with the overlay off turns it on with the translation', async ({
  extension, staticServer, fakeServer,
}) => {
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  // No recognition yet: the confirmation is followed by the loading indicator until the first line.
  fakeServer.holdStream(true);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] })
    .toBe('Субтитры: вкл · Запускаю распознавание…');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 3000 }).toBe('Запускаю распознавание…');
  fakeServer.holdStream(false);
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({ cue: streamLines[0].text, flash: '' });

  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] }).toBe('Субтитры: выкл');
  expect((await readOverlay(cdp)).cue).toBe('');
  const offAt = Date.now();
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 3000 }).toBe('');
  expect(Date.now() - offAt).toBeLessThan(2500);
  expect(await page.locator('[data-st-subs-overlay]').evaluate((host) => host.hidden)).toBe(true);

  // Alt+T with the overlay off: on, with the translation, remembered for English videos
  await page.keyboard.press('Alt+t');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] }).toMatch(/^Перевод: вкл/);
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: streamLines[0].text, translation: translated('en', streamLines[0].text),
  });
  expect(await storedDisplay(extension)).toEqual({ en: { orig: true, trans: true } });
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 3000 }).toBe('');

  await page.keyboard.press('Alt+t');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: '', flash: 'Перевод: выкл' });
  expect(await storedDisplay(extension)).toEqual({ en: { orig: true, trans: false } });
});

test('the confirmation shows in fullscreen', async ({ extension, staticServer }) => {
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await video.evaluate((v) => document.addEventListener('click', () => v.requestFullscreen(), { once: true }));
  await page.mouse.click(680, 25);
  await expect.poll(() => video.evaluate((v) => document.fullscreenElement === v)).toBe(true);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] }).toMatch(/^Субтитры: вкл/);
  expect(await video.evaluate((v) => v.querySelector('[data-st-subs-overlay]')?.matches(':popover-open'))).toBe(true);
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({ cue: streamLines[0].text });
});

test('the confirmation shows in the video iframe that owns the subtitles', async ({ extension, staticServer }) => {
  const url = staticServer.url + '/wrapper.html';
  const page = await extension.context.newPage();
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<button id="outside">Outside player</button><iframe width="680" height="400" src="/video.html"></iframe>',
  }));
  await page.goto(url);
  const video = page.frameLocator('iframe').locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  await waitForIframeOwner(extension, page, staticServer.url + '/video.html');
  await seek(video, 2);
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await page.locator('#outside').focus();
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { intervals: [50, 100] }).toMatch(/^Субтитры: вкл/);
  expect(await page.locator('[data-st-subs-overlay]').count()).toBe(0);
  await expect.poll(async () => (await readOverlay(cdp)).cue, { timeout: 10_000 }).toBe(streamLines[0].text);
});

test('Russian videos show nothing by default; Alt+T turns on the translation for them', async ({
  extension, staticServer, fakeServer,
}) => {
  fakeServer.setStreamLines(russianLines);
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 10_000 }).toBe(CHOOSE);
  expect(await readOverlay(cdp)).toMatchObject({ cue: '', translation: '' });
  await page.keyboard.press('Alt+t');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: '', translation: translated('ru', russianLines[0].text),
  });
  expect(await storedDisplay(extension)).toEqual({ ru: { orig: false, trans: true } });
});

test('an unknown language with an empty English set still starts a Russian video', async ({
  extension, staticServer, fakeServer,
}) => {
  fakeServer.setStreamLines(russianLines);
  await seedDisplay(extension, { en: { orig: false, trans: false }, ru: { orig: false, trans: true } });
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: '', translation: translated('ru', russianLines[0].text),
  });
});

test('Alt+T that would leave nothing turns the overlay off and keeps the stored set', async ({
  extension, staticServer, fakeServer,
}) => {
  fakeServer.setStreamLines(russianLines);
  await seedDisplay(extension, { ru: { orig: false, trans: true } });
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).translation, { timeout: 10_000 })
    .toBe(translated('ru', russianLines[0].text));
  await page.keyboard.press('Alt+t');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '', translation: '', flash: 'Субтитры: выкл' });
  expect(await storedDisplay(extension)).toEqual({ ru: { orig: false, trans: true } });
  await page.keyboard.press('Alt+t');
  await expect.poll(async () => (await readOverlay(cdp)).translation, { timeout: 10_000 })
    .toBe(translated('ru', russianLines[0].text));
  expect(await storedDisplay(extension)).toEqual({ ru: { orig: false, trans: true } });
});

test('on a Whisper site the language follows the recognized lines when the audio track changes', async ({
  extension, staticServer, fakeServer,
}) => {
  await seedDisplay(extension, { ru: { orig: false, trans: true } });
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });
  // the owner switches the site's audio to Russian: the recognizer now gives Russian lines
  fakeServer.setStreamLines(russianLines.map((line, i) => ({ ...line, seq: streamLines.length + i + 1 })));
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: '', translation: translated('ru', russianLines[0].text),
  });
});

test('a mark with the original hidden keeps its text', async ({ extension, staticServer, fakeServer }) => {
  fakeServer.setStreamLines(russianLines);
  await seedDisplay(extension, { ru: { orig: false, trans: true } });
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: '', translation: translated('ru', russianLines[0].text),
  });
  await page.keyboard.press('Alt+m');
  const marks = () => fakeServer.requests.filter((r) => r.path === '/marks' && r.method === 'POST' && r.body?.kind === 'video');
  await expect.poll(() => marks()[0]?.body).toMatchObject({
    kind: 'video', text: russianLines[0].text, next: russianLines[1].text, source: 'asr', lang: 'ru',
  });
});

test.describe('a translation failure', () => {
  test.use({ translationRetryMs: 1000 });

  test('pauses the translation on this page and retries by itself; the checkbox stays on', async ({
    extension, staticServer, fakeServer,
  }) => {
    await seedDisplay(extension, { en: { orig: true, trans: true } });
    fakeServer.setUnavailable('/translate/lines', true);
    const { page, video, cdp } = await openOverlayPage(extension, staticServer);
    await seek(video, 2);
    await page.keyboard.press('Alt+c');
    await expect.poll(async () => (await readOverlay(cdp)).translation, { timeout: 10_000 })
      .toBe('Модель недоступна — повторю сам');
    const failed = () => fakeServer.requests.filter((r) => r.path === '/translate/lines' && r.status === 503).length;
    expect(failed()).toBe(1);
    expect(await storedDisplay(extension)).toEqual({ en: { orig: true, trans: true } });

    const panel = await extension.context.newPage();
    await page.bringToFront();
    await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
    await panel.locator('#btnSettings').click();
    await expect(panel.locator('#sShowTrans')).toBeChecked();
    await expect(panel.locator('#displayStatus')).toContainText('приостановлен');
    await expect(panel.locator('#displayStatus')).toContainText('модель недоступна');
    await expect(panel.locator('#displayStatus')).not.toContainText('{');

    // the notice ends; nothing is asked every frame meanwhile
    await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });
    expect(failed()).toBeLessThanOrEqual(3);
    fakeServer.setUnavailable('/translate/lines', false);
    await expect.poll(() => readOverlay(cdp), { timeout: 15_000 }).toMatchObject({
      cue: streamLines[0].text, translation: translated('en', streamLines[0].text),
    });
    await expect(panel.locator('#sShowTrans')).toBeChecked();
    expect(await storedDisplay(extension)).toEqual({ en: { orig: true, trans: true } });
  });
});

test('the panel checkboxes follow the video language and change open tabs', async ({ extension, staticServer, fakeServer }) => {
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });

  const panel = await extension.context.newPage();
  await page.bringToFront();
  await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
  await panel.locator('#btnSettings').click();
  const orig = panel.locator('#sShowOrig');
  const trans = panel.locator('#sShowTrans');
  await expect(panel.locator('#sShowTransLabel')).toHaveText('Перевод (на русский)');
  await expect(orig).toBeChecked();
  await expect(trans).not.toBeChecked();
  await expect(panel.locator('#displayStatus')).toContainText('Ролик на английском');
  await expect(panel.locator('#displayStatus')).toContainText('распознавание звука');

  await trans.check();
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: translated('en', streamLines[0].text) });
  await orig.uncheck();
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '', translation: translated('en', streamLines[0].text) });
  expect(await storedDisplay(extension)).toEqual({ en: { orig: false, trans: true } });

  // Alt+T with only the translation shown: overlay off, the checkbox stays
  await page.keyboard.press('Alt+t');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '', translation: '' });
  await expect(trans).toBeChecked();
  await expect(panel.locator('#displayStatus')).toContainText('субтитры выключены');
  await page.keyboard.press('Alt+c');
  await orig.check();
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: translated('en', streamLines[0].text) });
  // a hotkey change shows up in the panel
  await page.keyboard.press('Alt+t');
  await expect(trans).not.toBeChecked();

  // a Russian video in the same tab: the Russian set (nothing by default) and the other direction
  fakeServer.setStreamLines(russianLines);
  await page.goto(staticServer.url + '/video.html?next=1');
  await page.evaluate(() => window.videoReady);
  await seek(page.locator('video'), 2);
  await expect(panel.locator('#sShowTransLabel')).toHaveText('Перевод (на английский)', { timeout: 10_000 });
  await expect(orig).not.toBeChecked();
  await expect(trans).not.toBeChecked();
  await expect(panel.locator('#displayStatus')).toContainText('Ролик на русском');
  await expect(panel.locator('#displayStatus')).toContainText('Ничего не выбрано');
  await trans.check();
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({
    cue: '', translation: translated('ru', russianLines[0].text),
  });
  expect(await storedDisplay(extension)).toEqual({ en: { orig: true, trans: false }, ru: { orig: false, trans: true } });
});

test('a new video starts clean: no carried pause or notice, and auto-start shows the loading hint', async ({
  extension, staticServer, fakeServer,
}) => {
  await seedDisplay(extension, { en: { orig: true, trans: true } });
  fakeServer.setUnavailable('/translate/lines', true);
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).translation, { timeout: 10_000 }).toBe('Модель недоступна — повторю сам');
  fakeServer.setUnavailable('/translate/lines', false);
  fakeServer.holdStream(true);
  // SPA navigation: the per-site preference starts the next video by itself
  await page.evaluate(() => history.pushState({}, '', '?next=1'));
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 8000 }).toBe('Запускаю распознавание…');
  expect((await readOverlay(cdp)).translation).toBe('');
  fakeServer.holdStream(false);
  // the 20 s pause of the previous video does not hold the translation back
  await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({
    cue: streamLines[0].text, translation: translated('en', streamLines[0].text), flash: '',
  });
});

test('YouTube sentence mode with only «Перевод»: the translation follows the video, the line is not painted', async ({
  extension, staticServer, fakeServer,
}) => {
  const videoId = 'testVideo01';
  const texts = ['We reached the bank.', 'A boatman waved.', 'It was getting dark.', 'We went home.'];
  const events = texts.map((utf8, i) => ({ tStartMs: 1500 * i, dDurationMs: 1500, segs: [{ utf8 }] }));
  const tracks = [{ languageCode: 'en', baseUrl: '/api/timedtext?v=' + videoId + '&lang=en' }];
  await seedDisplay(extension, { en: { orig: false, trans: true } });
  const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events });
  const { page, video } = await openVideo(extension, yt.url);
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await seek(video, 0.5);
  await page.keyboard.press('Alt+c');
  const sentences = () => fakeServer.requests.filter((r) => r.path === '/translate/sentence' && r.body).map((r) => r.body);
  await expect.poll(() => readOverlay(cdp), { timeout: 15_000 }).toMatchObject({ cue: '', translation: 'RU: ' + texts[0] });
  expect(sentences()[0]).toMatchObject({ text: texts[0], from: 'en', to: 'ru', videoId });
  await seek(video, 3.2);
  await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({ cue: '', translation: 'RU: ' + texts[2] });
  expect(fakeServer.requests.filter((r) => r.path === '/translate/lines')).toHaveLength(0);
});

for (const withEnglish of [true, false]) {
  test(`a Russian-audio YouTube video ${withEnglish ? 'with English author captions shows them as «Перевод», no model' : 'without English captions: model translation of the Russian transcript'}`, async ({
    extension, staticServer, fakeServer,
  }) => {
    const videoId = 'testVideo01';
    const english = ['We reached the bank.', 'A boatman waved.'];
    const russian = ['Мы дошли до берега.', 'Паромщик помахал.'];
    fakeServer.setStreamLines(russianLines);
    await seedDisplay(extension, { ru: { orig: true, trans: true } });
    await extension.context.route('https://www.youtube.com/**', async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === '/api/timedtext') {
        const texts = searchParams.get('lang') === 'ru' ? russian : english;
        return route.fulfill({ json: { events: texts.map((utf8, i) => ({ tStartMs: 1000 + 3000 * i, dDurationMs: 2500, segs: [{ utf8 }] })) } });
      }
      if (pathname !== '/watch' && pathname !== '/media/en-short.webm') return route.abort();
      const fixture = pathname === '/watch' ? '/video.html' : pathname;
      return route.fulfill({ response: await extension.context.request.get(staticServer.url + fixture) });
    });
    const base = 'https://www.youtube.com/api/timedtext?v=' + videoId;
    const tracks = [
      ...(withEnglish ? [{ languageCode: 'en', baseUrl: base + '&lang=en' }] : []),
      { languageCode: 'ru', baseUrl: base + '&lang=ru' },
    ];
    await extension.context.addInitScript(({ videoId, tracks }) => {
      window.ytInitialPlayerResponse = {
        videoDetails: { videoId, channelId: 'test-channel', title: 'Паром', author: 'Река', defaultAudioLanguage: 'ru' },
        captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
      };
    }, { videoId, tracks });
    const { page, video } = await openVideo(extension, 'https://www.youtube.com/watch?v=' + videoId);
    const cdp = await extension.context.newCDPSession(page);
    await cdp.send('DOM.enable', { includeWhitespace: 'all' });
    await seek(video, 2);
    await page.keyboard.press('Alt+c');
    // the line is the recognized Russian speech, not the English captions
    await expect.poll(() => readOverlay(cdp), { timeout: 15_000 }).toMatchObject({
      cue: russianLines[0].text, translation: withEnglish ? english[0] : 'EN: ' + russian[0],
    });
    const model = () => fakeServer.requests.filter((r) => (r.path === '/translate/sentence' || r.path === '/translate/lines') && r.body);
    if (withEnglish) {
      // the author's English follows the video time
      await seek(video, 4.5);
      await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({ translation: english[1] });
      expect(model()).toHaveLength(0);
    } else {
      expect(model()[0].body).toMatchObject({ text: russian[0], from: 'ru', to: 'en' });
    }

    const panel = await extension.context.newPage();
    await page.bringToFront();
    await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
    await panel.locator('#btnSettings').click();
    await expect(panel.locator('#sShowTransLabel')).toHaveText('Перевод (на английский)');
    await expect(panel.locator('#displayStatus')).toContainText('распознавание звука');
  });
}

test('after a dub switch on a Whisper site Alt+C detects the language again', async ({ extension, staticServer, fakeServer }) => {
  // Russian dub first: nothing chosen for Russian, so the lines stop
  fakeServer.setStreamLines(russianLines);
  const { page, video, cdp } = await openOverlayPage(extension, staticServer);
  await seek(video, 2);
  await page.keyboard.press('Alt+c');
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 10_000 }).toBe(CHOOSE);
  await expect.poll(async () => (await readOverlay(cdp)).flash, { timeout: 4000 }).toBe('');
  // the owner switches the dub to English and presses Alt+C again
  fakeServer.setStreamLines(streamLines.map((line, i) => ({ ...line, seq: russianLines.length + i + 1 })));
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp), { timeout: 10_000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });
});
