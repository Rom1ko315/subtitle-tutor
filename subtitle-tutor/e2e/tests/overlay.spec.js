const { expect } = require('@playwright/test');
const { streamLines } = require('./fake-server');
const {
  CAPTION_KEYS, fakeYouTube, openVideo, playerCaptions, readOverlay, seek, storedCaptionKeys, test, waitForIframeOwner,
} = require('./helpers');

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

  // the local model is down: one notice, and the translation pauses on this page instead of asking every
  // frame; the stored «Перевод» stays on
  fakeServer.setUnavailable('/translate/lines', true);
  await page.keyboard.press('Alt+t');
  await expect.poll(async () => (await readOverlay(cdp)).translation).toMatch(/Model unavailable|Модель недоступна/);
  await expect.poll(() => readOverlay(cdp), { timeout: 8000 }).toMatchObject({ cue: streamLines[0].text, translation: '' });
  expect(byPath('/translate/lines')).toHaveLength(1);
  expect(await extension.sw.evaluate(async () => (await chrome.storage.local.get('display')).display))
    .toEqual({ en: { orig: true, trans: true } });
  fakeServer.setUnavailable('/translate/lines', false);
  await page.keyboard.press('Alt+t');
  await expect.poll(() => extension.sw.evaluate(async () => (await chrome.storage.local.get('display')).display))
    .toEqual({ en: { orig: true, trans: false } });

  // Alt+T is a switch: every line gets its translation until it is pressed again
  const failed = byPath('/translate/lines').length;
  await page.keyboard.press('Alt+t');
  await expect.poll(() => byPath('/translate/lines').at(-1)?.body).toEqual({
    lines: streamLines.map((l) => l.text), from: 'en', to: 'ru', before: [], after: [],
  });
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: 'RU: ' + streamLines[0].text });
  await page.waitForTimeout(5500);
  expect(await readOverlay(cdp)).toMatchObject({ cue: streamLines[0].text, translation: 'RU: ' + streamLines[0].text });
  await seek(video, 4.5);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[1].text, translation: 'RU: ' + streamLines[1].text });
  expect(byPath('/translate/lines')).toHaveLength(failed + 1); // the next line came with the first request
  await page.keyboard.press('Alt+t');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: streamLines[1].text, translation: '' });

  fakeServer.dropStream(videoId);
  await expect.poll(() => push().filter((r) => r.body.videoId === videoId).length, { timeout: 8000 }).toBeGreaterThan(1);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => byPath('/stream/stop').map((r) => r.body.videoId)).toContain(videoId);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: '' });
  expect(await extension.sw.evaluate(async () => (await chrome.storage.local.get('subsByChannel')).subsByChannel))
    .toMatchObject({ '127.0.0.1': false });
});

test.describe('translation retry and reset', () => {
  const retryMs = 1000;
  test.use({ translationRetryMs: retryMs });

  for (const [from, to, texts] of [
    ['en', 'ru', ['We got there.', 'It was cold.', 'We took the train.', '♪', '[Music]', '...', 'It was dark.', 'We ate.', 'We slept.']],
    ['ru', 'en', ['Мы приехали.', 'Было холодно.', 'Мы сели в поезд.', '♪', '[Музыка]', '...', 'Стало темно.', 'Мы поели.', 'Мы уснули.']],
  ]) {
    const target = texts[2];
    const guesses = to === 'ru' ? ['Мы поехали.', 'Мы поехали поездом.'] : ['We went.', 'We went by train.'];
    for (const [kind, replies] of [
      ['empty', [{ text: '' }, { text: '' }, { text: '' }]],
      ['unsure', guesses.map((text) => ({ text, unsure: true }))],
    ]) {
      test(`${from}>${to}: ${kind} replies stop at the attempt limit and reset refetches them`, async ({ extension, staticServer, fakeServer }) => {
        const times = [0, 0.6, 1.2, 3.6, 4, 4.4, 4.8, 5.2, 5.6, 6];
        fakeServer.setStreamLines(texts.map((text, i) => ({
          start: times[i], end: times[i + 1], text, lang: from, seq: i + 1,
        })));
        fakeServer.setTranslationReplies(target, replies);
        // the original stays visible for Russian too (its default shows nothing)
        await extension.sw.evaluate((display) => chrome.storage.local.set({ display }), { [from]: { orig: true, trans: false } });
        const { page, video } = await openVideo(extension, staticServer.url + '/video.html');
        await page.evaluate(() => {
          window.sentenceTranscriptRequests = [];
          window.addEventListener('message', ({ data }) => {
            if (data?.__subtitleTutor === 'yt-translation-request') window.sentenceTranscriptRequests.push(data);
          });
        });
        const cdp = await extension.context.newCDPSession(page);
        await cdp.send('DOM.enable', { includeWhitespace: 'all' });
        await page.keyboard.press('Alt+c');
        await seek(video, 1.5);
        await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: target, translation: '' });

        const requests = () => fakeServer.requests.filter((r) => r.path === '/translate/lines' && r.body);
        const targetRequests = () => requests().filter(({ body }) => body.lines.includes(target));
        const showAgain = async () => {
          await seek(video, 0.9);
          await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: texts[1] });
          await seek(video, 1.5);
        };
        const body = { lines: [target, texts[6]], from, to, before: texts.slice(0, 2), after: texts.slice(7) };
        await page.keyboard.press('Alt+t');
        await expect.poll(() => targetRequests()[0]?.body).toEqual(body);
        for (const [i, reply] of replies.entries()) {
          await expect.poll(() => targetRequests()[i]?.status).toBe(200);
          if (i === 1 && kind === 'empty') await video.evaluate((v) => v.pause());
          await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: target, translation: reply.text });
          await page.waitForTimeout(retryMs + 200);
          expect(targetRequests()).toHaveLength(i + 1);
          if (i === 0 && kind === 'empty') {
            await video.evaluate((v) => {
              v.playbackRate = 0.25;
              return v.play();
            });
          } else {
            await showAgain();
          }
        }
        await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: target, translation: replies.at(-1).text });
        await page.waitForTimeout(retryMs + 200);
        expect(targetRequests()).toHaveLength(replies.length);
        const sent = requests().flatMap(({ body }) => [...body.lines, ...body.before, ...body.after]);
        for (const marker of texts.slice(3, 6)) expect(sent).not.toContain(marker);

        const panel = await extension.context.newPage();
        await panel.goto('chrome-extension://' + extension.extId + '/sidepanel.html');
        await panel.locator('#btnSettings').click();
        await panel.locator('#btnResetTranslations').click();
        await expect(panel.locator('#resetTranslationsStatus')).toContainText('(1)');
        expect(fakeServer.requests.some((r) => r.path === '/translate/reset' && r.method === 'POST')).toBe(true);
        expect(await extension.sw.evaluate(async () => (await chrome.storage.local.get('translationsResetAt')).translationsResetAt))
          .toBeGreaterThan(0);
        await expect.poll(() => targetRequests()).toHaveLength(replies.length + 1);
        await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: target, translation: to.toUpperCase() + ': ' + target });
        expect(await page.evaluate(() => window.sentenceTranscriptRequests)).toEqual([]);
        expect(fakeServer.requests.filter((r) => r.path === '/translate/sentence')).toHaveLength(0);
      });
    }
  }
});

test.describe('YouTube sentence translation with fixture captions', () => {
  const retryMs = 1000;
  test.use({ translationRetryMs: retryMs });

  for (const [from, to, kind, texts, original, audio = from, russianTrack = false] of [
    ['en', 'ru', 'asr', ['We reached the bank.', 'A boatman waved.', '[ __ ]'], streamLines[0].text],
    ['ru', 'en', 'manual', ['Мы дошли до берега.', 'Паромщик помахал.', '[ __ ]'], 'Мы уже приехали.'],
    ['en', 'ru', 'manual', ['We reached the bank.', 'A boatman waved.', '[ __ ]'], 'We reached the bank.'],
    // Russian audio with English captions: the original is the Russian speech (display.spec.js)
  ]) {
    test(`${from}>${to} with ${kind} captions and ${audio} audio${russianTrack ? ' with Russian captions' : ''} uses the overlay language`, async ({
      extension, staticServer, fakeServer,
    }) => {
      const videoId = 'testVideo01';
      const url = 'https://www.youtube.com/watch?v=' + videoId;
      const captionReads = [];
      const badSentence = from === 'en' ? 'The ferry left.' : 'Паром ушёл.';
      const expectedTexts = [...texts, badSentence];
      const retryKey = kind === 'asr' ? 'Alt+t' : from === 'ru' ? 'Alt+c' : null;
      const translated = (text) => to.toUpperCase() + ': ' + text;
      const guesses = to === 'ru' ? ['Он помахал.', 'Паромщик помахал рукой.'] : ['He waved.', 'The boatman waved.'];
      fakeServer.setStreamLines(streamLines.map((line, i) => ({ ...line, lang: from, text: i === 0 ? original : line.text })));
      fakeServer.setTranslationReplies(texts[1], guesses.map((text) => ({ text, unsure: true })));
      fakeServer.setTranslationReplies(texts[2], [{ text: '', unsure: true }, { text: '', unsure: false }]);
      fakeServer.setTranslationReplies(badSentence, [{ status: 400 }]);
      await extension.context.route('https://www.youtube.com/**', async (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (pathname === '/api/timedtext') {
          captionReads.push(searchParams.get('kind'));
          if (retryKey && captionReads.length === 1) return route.fulfill({ json: { events: [] } });
          return route.fulfill({ json: { events: expectedTexts.map((utf8, i) => ({
            tStartMs: 1000 + 1500 * i + (i === 3 ? 1000 : 0), dDurationMs: 1500, segs: [{ utf8 }],
          })) } });
        }
        if (pathname !== '/watch' && pathname !== '/media/en-short.webm') return route.abort();
        const fixture = pathname === '/watch' ? '/video.html' : pathname;
        return route.fulfill({ response: await extension.context.request.get(staticServer.url + fixture) });
      });
      const captionUrl = 'https://www.youtube.com/api/timedtext?v=' + videoId + '&lang=' + from;
      const videoDetails = { videoId, channelId: 'test-channel', title: 'The Last Ferry', author: 'River Walks', defaultAudioLanguage: audio };
      const track = { languageCode: from, baseUrl: captionUrl + '&kind=' + kind, kind: kind === 'asr' ? kind : undefined };
      const tracks = kind === 'manual' ? [
        ...(!russianTrack && audio === from ? [{ languageCode: from, kind: 'asr', baseUrl: captionUrl + '&kind=asr' }] : []),
        track,
        ...(russianTrack ? [{ languageCode: 'ru', baseUrl: captionUrl + '&kind=ru-manual' }] : []),
      ] : [track];
      await extension.context.addInitScript(({ videoDetails, tracks }) => {
        window.ytInitialPlayerResponse = { videoDetails, captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } } };
        window.translationTranscriptRequests = [];
        window.translationTranscriptErrors = [];
        window.addEventListener('message', ({ data }) => {
          if (data?.__subtitleTutor === 'yt-translation-request') window.translationTranscriptRequests.push(data);
          if (data?.__subtitleTutor === 'yt-translation-transcript' && data.error) window.translationTranscriptErrors.push(data.error);
        });
      }, { videoDetails, tracks });

      // the original stays visible for Russian videos too (their default shows nothing)
      await extension.sw.evaluate((display) => chrome.storage.local.set({ display }), {
        en: { orig: true, trans: false }, ru: { orig: true, trans: false },
      });
      const { page, video } = await openVideo(extension, url);
      const cdp = await extension.context.newCDPSession(page);
      await cdp.send('DOM.enable', { includeWhitespace: 'all' });
      const requests = () => fakeServer.requests.filter((r) => r.path === '/translate/sentence' && r.body);
      await seek(video, 1.2);
      // Alt+T with the overlay off turns it on with the translation
      await page.keyboard.press(from === 'ru' ? 'Alt+t' : 'Alt+c');
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: original });
      if (from === 'en') await page.keyboard.press('Alt+t');
      if (retryKey) {
        await expect.poll(() => page.evaluate(() => window.translationTranscriptErrors)).toEqual(['need_cc']);
        await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: original, translation: translated(original) });
        expect(await page.evaluate(() => window.translationTranscriptRequests)).toHaveLength(1);
        expect(requests()).toHaveLength(0);
        await page.keyboard.press(retryKey);
        await page.keyboard.press(retryKey);
      }
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: original, translation: translated(texts[0]) });
      await expect.poll(() => requests()[3]?.status).toBe(400);
      const body = { from, to, videoId, title: videoDetails.title, channel: videoDetails.author };
      const firstContext = [{ text: texts[0], translation: translated(texts[0]) }];
      expect(requests().slice(0, 4).map((r) => r.body)).toEqual([
        { ...body, text: texts[0], before: [], after: [texts[1]] },
        { ...body, text: texts[1], before: firstContext, after: [texts[2]] },
        { ...body, text: texts[2], before: firstContext, after: [badSentence] },
        { ...body, text: badSentence, before: [], after: [] },
      ]);
      await seek(video, 2.8);
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ translation: guesses[1] });
      await seek(video, 4.2);
      await expect.poll(() => requests().filter(({ body }) => body.text === texts[2])).toHaveLength(2);
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ translation: '' });
      await seek(video, 1.2);
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ translation: translated(texts[0]) });
      await page.waitForTimeout(retryMs + 200);
      expect(requests().map(({ body }) => body.text)).toEqual([...expectedTexts, texts[1], texts[2]]);

      await extension.sw.evaluate(() => chrome.storage.local.set({ translationsResetAt: Date.now() }));
      await expect.poll(() => requests()[6]?.body).toEqual({ ...body, text: texts[0], before: [], after: [texts[1]] });
      await expect.poll(() => readOverlay(cdp)).toMatchObject({ cue: original, translation: translated(texts[0]) });
      expect(captionReads).toEqual(retryKey ? [kind, kind] : [kind]);
      const transcriptRequests = await page.evaluate(() => window.translationTranscriptRequests);
      expect(transcriptRequests).toHaveLength(retryKey ? 2 : 0);
      if (retryKey) expect(transcriptRequests[1].requestId).not.toBe(transcriptRequests[0].requestId);
    });
  }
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

test('audio appended in pieces is pushed as whole timed clusters with the init segment', async ({ extension, staticServer, fakeServer }) => {
  const { page } = await openVideo(extension, staticServer.url + '/video.html?chunked=1');
  const pushes = () => fakeServer.requests.filter((r) => r.path === '/stream/push' && r.body).map((r) => r.body);
  await page.keyboard.press('Alt+c');
  await expect.poll(() => pushes().length, { timeout: 8000 }).toBeGreaterThanOrEqual(4);
  const all = pushes();
  expect(Buffer.from(all[0].init, 'base64').subarray(0, 4).toString('hex')).toBe('1a45dfa3');
  for (const push of all) {
    expect(Buffer.from(push.data, 'base64').subarray(0, 4).toString('hex')).toBe('1f43b675');
    expect(push.end).toBeGreaterThan(push.start);
  }
  const ordered = [...all].sort((a, b) => a.start - b.start);
  expect(ordered[0].start).toBeLessThan(0.05);
  for (let i = 1; i < ordered.length; i++) expect(Math.abs(ordered[i].start - ordered[i - 1].end)).toBeLessThan(0.05);
});

test('an unchanged iframe resumes ASR after its tab changes URL', async ({ extension, staticServer, fakeServer }) => {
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
  await page.locator('#outside').focus();
  await page.keyboard.press('Alt+c');
  const idsFor = (path) => fakeServer.requests.filter((r) => r.path === path && r.body).map((r) => r.body.videoId);
  await expect.poll(() => idsFor('/stream/push').length).toBeGreaterThan(0);
  const first = idsFor('/stream/push')[0];

  await page.evaluate(() => history.pushState({}, '', '?next=1'));
  await expect.poll(() => idsFor('/stream/stop')).toContain(first);
  await expect.poll(() => idsFor('/stream/push').some((id) => id !== first)).toBe(true);
});

test('Alt+C shows an offline indicator without an error message over the video', async ({ extension, staticServer, fakeServer }) => {
  fakeServer.setUnavailable('/stream/tick', true);
  const { page } = await openVideo(extension, staticServer.url + '/video.html');
  const cdp = await extension.context.newCDPSession(page);
  await cdp.send('DOM.enable', { includeWhitespace: 'all' });
  await page.keyboard.press('Alt+c');
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ status: 'offline', cue: '', translation: '' });
  fakeServer.setUnavailable('/stream/tick', false);
  await seek(page.locator('video'), 2);
  await expect.poll(() => readOverlay(cdp)).toMatchObject({ status: '', cue: streamLines[0].text });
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

test.describe("YouTube's own captions stay as the owner left them when text comes through the player", () => {
  const videoId = 'testVideo01';
  const texts = ['We reached the bank.', 'A boatman waved.', 'It was getting dark.', 'We went home.'];
  const events = texts.map((utf8, i) => ({ tStartMs: 1500 * i, dDurationMs: 1500, segs: [{ utf8 }] }));
  const tracks = [{ languageCode: 'en', baseUrl: '/api/timedtext?v=' + videoId + '&lang=en' }];
  const [PERSIST, STICKY] = CAPTION_KEYS;
  const seed = {
    [PERSIST]: '{"data":"false","expiration":1,"creation":1}',
    [STICKY]: '{"data":"de","expiration":1,"creation":1}',
  };
  const local = (keys) => Object.fromEntries(Object.entries(keys).map(([key, raw]) => ['localStorage:' + key, raw]));

  async function translateThroughPlayer(page, video, fakeServer, yt) {
    await video.evaluate((v) => {
      v.loop = true;
      return v.play();
    });
    await page.keyboard.press('Alt+c');
    await page.keyboard.press('Alt+t');
    // the direct request is empty (no PO token), so the text comes from the player's own request
    await expect.poll(() => fakeServer.requests.filter((r) => r.path === '/translate/sentence' && texts.includes(r.body?.text)).length)
      .toBeGreaterThan(0);
    // the overlay and the translation share one borrowed track
    expect((await playerCaptions(page)).calls.filter(([action]) => action === 'load')).toHaveLength(1);
    expect(yt.playerReads().length).toBeGreaterThan(0);
    await video.evaluate((v) => v.pause());
    await page.waitForTimeout(1500); // the last storage restore runs a second after the read
  }

  test('captions stay off and the stored setting is untouched; a reload starts without captions', async ({
    extension, staticServer, fakeServer,
  }) => {
    const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events, local: seed });
    const { page, video } = await openVideo(extension, yt.url);
    expect(await storedCaptionKeys(page)).toEqual(local(seed));
    await translateThroughPlayer(page, video, fakeServer, yt);

    expect(await storedCaptionKeys(page)).toEqual(local(seed));
    const after = await playerCaptions(page);
    expect(after).toMatchObject({ pressed: 'false', showing: false, startedOn: false, visible: [] });
    expect(after.samples).toBeGreaterThan(10);
    expect(after.calls).toEqual([['load', 'captions'], ['set', 'en'], ['set', ''], ['unload', 'captions']]);

    await page.reload();
    await page.evaluate(() => window.videoReady);
    await page.waitForTimeout(500);
    expect(await playerCaptions(page)).toMatchObject({ pressed: 'false', showing: false, startedOn: false, visible: [] });
    expect(await storedCaptionKeys(page)).toEqual(local(seed));
  });

  test('captions the owner turned on with CC stay on with his stored setting', async ({ extension, staticServer, fakeServer }) => {
    const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events });
    const { page, video } = await openVideo(extension, yt.url);
    await page.click('#movie_player .ytp-subtitles-button');
    const owner = await storedCaptionKeys(page);
    expect(JSON.parse(owner['localStorage:' + PERSIST]).data).toBe('true');
    await page.waitForTimeout(700); // the baseline is taken after YouTube stored the press
    await translateThroughPlayer(page, video, fakeServer, yt);

    expect(await storedCaptionKeys(page)).toEqual(owner);
    expect(await playerCaptions(page)).toMatchObject({ pressed: 'true', showing: true });
    await page.reload();
    await page.evaluate(() => window.videoReady);
    expect(await playerCaptions(page)).toMatchObject({ pressed: 'true', startedOn: true });
  });

  test('an old "captions on" trace is removed once, and a later setting of the owner is kept', async ({
    extension, staticServer,
  }) => {
    const trace = { [PERSIST]: '{"data":"true","expiration":1,"creation":1}', [STICKY]: '{"data":"ru","expiration":1,"creation":1}' };
    const yt = await fakeYouTube(extension, staticServer, { videoId, tracks, events, local: trace });
    const { page } = await openVideo(extension, yt.url);
    const cleanupDone = () => extension.sw.evaluate(async () => (await chrome.storage.local.get('ccCleanupDone')).ccCleanupDone);
    await expect.poll(cleanupDone).toBe(true);
    // removed at document_start, often before the player reads it; otherwise switched off right after
    await expect.poll(() => playerCaptions(page)).toMatchObject({ pressed: 'false', showing: false });
    expect(await storedCaptionKeys(page)).toEqual(local({ [STICKY]: trace[STICKY] }));

    await page.reload();
    await page.evaluate(() => window.videoReady);
    expect(await playerCaptions(page)).toMatchObject({ pressed: 'false', startedOn: false });

    // the owner's own "captions on" from now on is not a trace
    await page.evaluate((trace) => localStorage.setItem(trace[0], trace[1]), [PERSIST, trace[PERSIST]]);
    await page.reload();
    await page.evaluate(() => window.videoReady);
    await page.waitForTimeout(1500);
    expect(await playerCaptions(page)).toMatchObject({ pressed: 'true', showing: true, startedOn: true });
    expect(await storedCaptionKeys(page)).toEqual(local(trace));
  });
});
