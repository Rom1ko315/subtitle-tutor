'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: settle } = require('node:timers/promises');
const { test } = require('node:test');
const { Script } = require('node:vm');
const { buildSentences, sentenceAt, nextToTranslate } = require('../../extension/lib/sentences.js');
const { webVideoId } = require('../../extension/lib/video-id.js');

const filename = require.resolve('../../extension/content.js');
const source = readFileSync(filename, 'utf8');
const script = new Script(source.slice(source.indexOf('  const translationFrom'),
  source.indexOf("  window.addEventListener('scroll', positionOverlay")), { filename });

const english = ['We reached the bank.', 'A boatman waved.', 'The ferry left.', 'The wind rose.'];
const russian = ['Мы дошли до берега.', 'Паромщик помахал.', 'Паром ушёл.', 'Ветер усилился.'];
const cues = (texts) => texts.map((text, index) => ({ start: 2 * index, end: 2 * index + 2, text }));

function harness(lang, texts) {
  const transcriptRequests = [];
  const translations = [];
  const timers = new Map();
  let nextTimer = 0;
  const clock = { now: 0 };
  const context = {
    buildSentences, sentenceAt, nextToTranslate, webVideoId,
    document: { hidden: false },
    location: { href: '' },
    main: { currentTime: 0.5, paused: true, ended: false },
    Date: { now: () => clock.now },
    translationGeneration: 0, translationNotice: null,
    translationWanted: () => true, translationPause: { until: 0, streak: 0, timer: 0 },
    renderOverlay() {},
    clearTimeout(id) { timers.delete(id); },
    setTimeout(callback, delay) {
      timers.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    window: { postMessage: (message) => transcriptRequests.push(structuredClone(message)) },
    chrome: { runtime: { sendMessage: (message) => new Promise((reply, reject) => {
      translations.push({ message: structuredClone(message), reply, reject });
    }) } },
  };
  script.runInNewContext(context);
  const navigate = (id) => {
    context.location.href = 'https://www.youtube.com/watch?v=' + id;
    context.ytMeta = { videoId: id, title: 'The Last Ferry', channel: 'River Walks' };
    context.subVideo = {
      youtubeId: id, key: webVideoId(context.location.href), source: id,
      author: null, wantsStream: true, streamLang: lang, stream: { lines: cues(texts) }, transcriptAttempts: 0,
    };
    return context.subVideo;
  };
  const video = navigate('testVideo01');
  const request = () => context.requestSentenceMode(context.subVideo);
  const receive = (response) => context.receiveSentenceTranscript({ ...transcriptRequests.at(-1), ...response });
  const load = () => {
    request();
    receive({ lang, lines: cues(texts) });
    return context.subVideo.sentenceMode;
  };
  const paint = (index) => {
    context.main.currentTime = index * 2 + 0.5;
    request();
    const current = context.subVideo;
    const mode = context.activeSentenceMode(current);
    return mode && context.sentenceTranslation(current, mode);
  };
  return { context, video, clock, timers, transcriptRequests, translations, request, receive, navigate, load, paint };
}

for (const [from, to, sources, targets] of [['en', 'ru', english, russian], ['ru', 'en', russian, english]]) {
  test(`${from}>${to}: the transcript follows the presented language and a late author track replaces it`, () => {
    const { context, video, transcriptRequests, request, load } = harness(from, sources);
    const mode = load();
    assert.equal(context.activeSentenceMode(video), mode);
    video.streamLang = to;
    assert.equal(context.activeSentenceMode(video), null);
    video.streamLang = from;
    assert.equal(context.activeSentenceMode(video), mode);

    video.author = { lines: cues(['The captain came aboard.']) };
    request();
    const authorMode = context.activeSentenceMode(video);
    assert.equal(authorMode.lang, 'en');
    assert.equal(authorMode.sentences[0].text, video.author.lines[0].text);
    assert.equal(transcriptRequests.length, 1);
    request();
    assert.equal(context.activeSentenceMode(video), authorMode);
  });

  test(`${from}>${to}: transcript failures wait for a toggle and have a two-retry budget`, () => {
    for (const error of ['need_cc', 'no_captions', 'video_changed', 'timeout']) {
      const { context, video, timers, transcriptRequests, request, receive, paint } = harness(from, sources);
      request();
      const [{ requestId }] = transcriptRequests;
      if (error === 'timeout') {
        const timer = timers.get(video.sentenceMode.transcriptTimer);
        assert.equal(timer.delay, 25_000);
        timer.callback();
      } else receive({ error });
      assert.equal(paint(0), null);
      assert.equal(context.translationPause.until, 0);
      assert.equal(context.translationNotice, null);
      assert.equal(transcriptRequests.length, 1);
      context.allowTranscriptRetry(video);
      request();
      assert.notEqual(transcriptRequests.at(-1).requestId, requestId);
      receive({ requestId, lang: from, lines: cues(sources) });
      assert.equal(video.sentenceMode.sentences, null);
      receive({ error: 'need_cc' });
      context.allowTranscriptRetry(video);
      request();
      receive({ error: 'no_captions' });
      context.allowTranscriptRetry(video);
      request();
      assert.equal(transcriptRequests.length, 3);
      assert.equal(paint(0), null);
    }

    const { context, video, request, receive, transcriptRequests } = harness(from, sources);
    request();
    receive({ error: 'need_cc' });
    context.allowTranscriptRetry(video);
    request();
    receive({ lang: from, lines: cues(sources) });
    assert.equal(transcriptRequests.length, 2);
    assert.ok(context.activeSentenceMode(video));
  });

  test(`${from}>${to}: a failure pauses translation on the page (choice kept); failures during the pause only extend it; 400 is terminal and silent`, async () => {
    const { context, translations, clock, timers, load, paint } = harness(from, sources);
    const mode = load();
    paint(0);
    translations[0].reply({ error: 'local_busy' });
    await settle();
    assert.equal(context.translationPause.until, 20_000);
    assert.equal(context.translationPause.streak, 1);
    assert.ok([...timers.values()].some(({ delay }) => delay >= 20_000), 'a retry is scheduled');
    assert.equal(context.translationNotice.key, 'overlay_trans_busy');
    context.translationNotice = null;
    clock.now = 20_000;
    paint(0);
    translations[1].reply({ error: 'local_down' });
    await settle();
    // during a pause a failure is not counted against the sentence: no blank, no per-sentence retry
    assert.equal(mode.done.size, 0);
    assert.equal(mode.failures.size, 0);
    assert.equal(mode.retryAt.has(0), false);
    assert.equal(context.translationPause.streak, 2);
    assert.equal(context.translationPause.until, 20_000 + 40_000);
    assert.equal(context.translationNotice, null, 'one notice per row of failures');
    clock.now = 60_000;
    paint(0);
    translations[2].reply({ translation: targets[0] });
    await settle();
    assert.equal(mode.done.get(0), targets[0]);
    assert.equal(context.translationPause.streak, 0, 'a fresh answer resets the back-off');
    paint(0);
    assert.equal(translations[3].message.text, sources[1]);
    translations[3].reply({ status: 400, error: 'Invalid sentence' });
    await settle();
    assert.equal(mode.done.get(1), '');
    assert.equal(mode.retryAt.has(1), false);
    assert.equal(context.translationPause.streak, 0);
    assert.equal(context.translationNotice, null);

    const fresh = harness(from, sources);
    const freshMode = fresh.load();
    fresh.paint(0);
    fresh.translations[0].reply({ status: 400 });
    await settle();
    assert.equal(freshMode.done.get(0), '');
    assert.equal(fresh.context.translationPause.until, 0);
    assert.equal(fresh.context.translationNotice, null);
  });

  test(`${from}>${to}: one sentence that keeps failing while the model answers others is left blank, with no notice and no page pause`, async () => {
    const { translations, clock, context, load, paint } = harness(from, sources);
    const mode = load();
    paint(0);
    translations[0].reply({ translation: targets[0] });
    await settle();
    for (const now of [0, 20_000, 40_000]) {
      clock.now = now;
      paint(1);
      assert.equal(translations.at(-1).message.text, sources[1]);
      translations.at(-1).reply({ error: 'local_busy' });
      await settle();
      if (now === 0) {
        clock.now = 19_999;
        paint(1);
        assert.equal(translations.at(-1).message.text, sources[2]);
        translations.at(-1).reply({ translation: targets[2] });
        await settle();
      }
    }
    assert.equal(mode.done.get(1), '');
    assert.equal(mode.retryAt.has(1), false);
    assert.equal(context.translationPause.until, 0);
    assert.equal(context.translationPause.streak, 0);
    assert.equal(context.translationNotice, null);
    assert.equal(translations.filter(({ message }) => message.text === sources[1]).length, 3);
  });

  test(`${from}>${to}: when nothing answers since a sentence first failed, its third failure pauses the page (notice, no blank) and it is retried when the model answers`, async () => {
    const { translations, clock, context, load, paint } = harness(from, sources);
    const mode = load();
    paint(0);
    translations[0].reply({ translation: targets[0] });
    await settle();
    for (const now of [0, 20_000, 40_000]) {
      clock.now = now;
      paint(1);
      assert.equal(translations.at(-1).message.text, sources[1]);
      translations.at(-1).reply({ error: 'local_busy' });
      await settle();
      if (now < 40_000) {
        assert.equal(context.translationPause.until, 0);
        assert.equal(context.translationNotice, null);
      }
    }
    assert.equal(mode.done.has(1), false, 'no permanent blank');
    assert.equal(mode.retryAt.has(1), false);
    assert.equal(context.translationPause.streak, 1);
    assert.equal(context.translationPause.until, 60_000);
    assert.equal(context.translationNotice.key, 'overlay_trans_busy');
    assert.equal(translations.filter(({ message }) => message.text === sources[1]).length, 3);
    // the model answers again: the failed sentence is asked again
    clock.now = 60_000;
    assert.equal(paint(1), '');
    assert.equal(translations.at(-1).message.text, sources[1]);
    translations.at(-1).reply({ translation: targets[1] });
    await settle();
    assert.equal(paint(1), targets[1]);
    assert.equal(context.translationPause.streak, 0);
  });

  for (const unsureText of [targets[1], '']) {
    test(`${from}>${to}: an unsure ${unsureText ? 'visible' : 'empty'} answer survives a dropped retry and stays out of context`, async () => {
      const { translations, clock, load, paint } = harness(from, sources);
      const mode = load();
      paint(0);
      translations.at(-1).reply({ translation: targets[0] });
      await settle();
      paint(1);
      translations.at(-1).reply({ translation: unsureText, unsure: true });
      await settle();
      assert.equal(paint(1), unsureText);
      assert.deepEqual(translations.at(-1).message.before, [{ text: sources[0], translation: targets[0] }]);
      translations.at(-1).reply({ translation: '', unsure: false });
      await settle();
      assert.equal(mode.retryAt.has(2), false);
      clock.now = 20_000;
      paint(1);
      assert.equal(mode.retryAt.get(1), 20_000);
      translations.at(-1).reject(new Error('message dropped'));
      await settle();
      assert.equal(mode.retryAt.get(1), 40_000);
      assert.equal(mode.done.get(1), unsureText);
      clock.now = 40_000;
      paint(1);
      assert.equal(translations.at(-1).message.text, sources[1]);
      translations.at(-1).reply({ translation: targets[1], unsure: true });
      await settle();
      assert.equal(mode.retryAt.has(1), false);
      clock.now = 80_000;
      assert.equal(paint(1), targets[1]);
      assert.deepEqual(translations.at(-1).message.before, []);
      assert.equal(translations.at(-1).message.text, sources[3]);
    });
  }

  for (const [label, replies] of [
    ['empty result', [{ translation: '', unsure: false }]],
    ['empty unsure result', [{ translation: '', unsure: true }]],
    ['HTTP 400', [{ status: 400 }]],
    ['exhausted retries', [null, null, null]],
  ]) {
    test(`${from}>${to}: keeps the displayed unsure translation after ${label}`, async () => {
      const { translations, clock, load, paint } = harness(from, sources.slice(0, 2));
      const mode = load();
      paint(0);
      translations[0].reply({ translation: targets[0], unsure: true });
      await settle();
      for (const [i, reply] of replies.entries()) {
        clock.now = 20_000 * (i + 1);
        assert.equal(paint(0), targets[0]);
        const request = translations[i + 1];
        assert.equal(request.message.text, sources[0]);
        if (reply) request.reply(reply);
        else request.reject(new Error('message dropped'));
        await settle();
        assert.equal(mode.done.get(0), targets[0]);
      }
      assert.equal(mode.retryAt.has(0), false);
      assert.equal(paint(0), targets[0]);
      assert.equal(translations.at(-1).message.text, sources[1]);
      assert.deepEqual(translations.at(-1).message.before, []);
    });
  }

  test(`${from}>${to}: clamps sentence payloads at word boundaries and sends metadata and the next sentence`, () => {
    const word = from === 'en' ? 'electroencephalographic' : 'высококвалифицированный';
    const text = Array(30).fill(word).join(' ');
    const { translations, load, paint } = harness(from, [text, sources[1]]);
    load();
    paint(0);
    const kept = Math.floor(601 / (word.length + 1));
    assert.deepEqual(translations[0].message, {
      type: 'cs:translate-sentence', text: Array(kept).fill(word).join(' '), from, to,
      videoId: 'testVideo01', title: 'The Last Ferry', channel: 'River Walks', before: [], after: [sources[1]],
    });
  });

  test(`${from}>${to}: a new SPA video has an independent slot and a late answer cannot free its request`, async () => {
    const { translations, video, load, navigate, paint } = harness(from, sources);
    const previous = load();
    paint(0);
    assert.equal(video.translating, previous);
    const next = navigate('testVideo02');
    const current = load();
    paint(1);
    assert.equal(next.translating, current);
    assert.deepEqual(translations.map(({ message }) => message.videoId), ['testVideo01', 'testVideo02']);
    translations[0].reply({ translation: targets[0] });
    await settle();
    assert.equal(next.translating, current);
    assert.equal(previous.done.size, 0);
    assert.equal(current.done.size, 0);
    paint(2);
    assert.equal(translations.length, 2);
    translations[1].reply({ translation: targets[1] });
    await settle();
    paint(2);
    assert.equal(current.done.get(1), targets[1]);
    assert.equal(translations.at(-1).message.text, sources[2]);
  });
}
