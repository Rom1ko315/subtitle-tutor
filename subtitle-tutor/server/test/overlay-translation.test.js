'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: settle } = require('node:timers/promises');
const { test } = require('node:test');
const { Script } = require('node:vm');

function section(file, first, last) {
  const filename = require.resolve('../../extension/' + file);
  const source = readFileSync(filename, 'utf8');
  const start = source.indexOf(first);
  const end = source.indexOf(last, start);
  assert.ok(start >= 0 && end > start);
  return new Script(source.slice(start, end), { filename });
}

const overlay = section('content.js', '  const translationFrom', "  window.addEventListener('scroll', positionOverlay");
const panel = section('sidepanel.js', 'let paneTransPreference;', 'function renderTransBtn()');
const english = ['We found a berth.', 'The wind was rising.', 'Look at the lighthouse.', 'The light went out.', 'We took the oars.'];
const russian = ['Мы нашли причал.', 'Ветер усиливался.', 'Посмотри на маяк.', 'Свет погас.', 'Мы взялись за вёсла.'];

for (const [from, to, sources, translations] of [['en', 'ru', english, russian], ['ru', 'en', russian, english]]) {
  const target = sources[2];
  const best = translations[2] + '…';
  test(`${from}>${to}: overlay uses two spoken neighbours on each side and bounds its attempt cache`, async () => {
    const calls = [];
    const attempts = new Map(Array.from({ length: 1000 }, (_, i) => ['old' + i, { count: 1 }]));
    const context = {
      main: { paused: false, ended: false },
      translating: false, translationGeneration: 0, subVideo: {}, canRetryShownCue: false,
      translationPause: { until: 0, streak: 0 },
      translations: new Map(), translationAttempts: attempts, renderOverlay() {},
      chrome: { runtime: { async sendMessage(message) {
        calls.push(structuredClone(message));
        return { lines: [best], unsure: [0] };
      } } },
    };
    overlay.runInNewContext(context);
    const lines = [
      sources[0], '♪', sources[1], '[♪]', target, '♪', '♪', '♪', '♪', '♪', sources[3], '♪', sources[4],
    ].map((text, start) => ({ text, start, lang: from }));
    assert.equal(context.lineTranslation(lines, 4), '');
    await settle();
    assert.equal(context.lineTranslation(lines, 4), best);
    assert.deepEqual(calls, [{
      type: 'cs:asr-translate', lines: [target], from,
      before: sources.slice(0, 2), after: sources.slice(3),
    }]);
    assert.equal(attempts.size, 1000);
    assert.equal(attempts.has('old0'), false);
    assert.equal(attempts.get(from + '|' + target).text, best);
  });

  test(`${from}>${to}: line context reaches at most ten seconds from either spoken edge of the batch`, async () => {
    const calls = [];
    const context = {
      main: { paused: false, ended: false },
      translating: false, translationGeneration: 0, subVideo: {}, canRetryShownCue: false,
      translationPause: { until: 0, streak: 0 },
      translations: new Map(), translationAttempts: new Map(), renderOverlay() {},
      chrome: { runtime: { async sendMessage(message) {
        calls.push(structuredClone(message));
        return { lines: translations.slice(1, 3) };
      } } },
    };
    overlay.runInNewContext(context);
    const lines = [
      [9.99, sources[4]], [10, sources[0]],
      [20, sources[1]], [24, target], [25, '♪'], [26, '♪'], [27, '♪'],
      [34, sources[3]], [34.01, sources[4]],
    ].map(([start, text]) => ({ start, text, lang: from }));
    context.lineTranslation(lines, 2);
    await settle();
    assert.deepEqual(calls, [{
      type: 'cs:asr-translate', lines: sources.slice(1, 3), from,
      before: [sources[0]], after: [sources[3]],
    }]);
  });

  for (const accepted of [false, true]) {
    test(`${from}>${to}: pane displays an unsure answer and re-asks once (${accepted ? 'accepted' : 'still unsure'})`, async () => {
      let clock = 0;
      let rendered;
      const calls = [];
      const cue = {
        dataset: { text: target, cue: 'cue-2' },
        querySelector: () => rendered,
        appendChild: (element) => { rendered = element; },
      };
      const context = {
        localStorage: { getItem: () => '1' },
        Date: { now: () => clock },
        detectLang: () => from, nativeLang: () => to,
        localRetryAfter: 0, TRANSLATION_BACKOFF_MS: 30_000,
        cur: () => ({ videoId: 'lighthouse' }),
        paneFollow: false,
        S: { server: 'local' },
        $: () => ({ querySelectorAll: () => [cue] }),
        document: { createElement: () => ({}) },
        api: async (route, body) => {
          calls.push([route, structuredClone(body)]);
          return calls.length === 1 ? { lines: [best], unsure: [0] }
            : { lines: [translations[2]], unsure: accepted ? [] : [0] };
        },
      };
      panel.runInNewContext(context);
      const shown = [{ text: target }];
      const check = () => context.requestTranslations({ lines: shown }, shown, 0);
      await check();
      assert.equal(rendered.textContent, best);
      assert.equal(rendered.className, 'tr');
      clock = 29_999;
      await check();
      assert.equal(calls.length, 1);
      clock = 30_000;
      await check();
      assert.equal(rendered.textContent, translations[2]);
      clock += 120_000;
      await check();
      assert.deepEqual(calls, Array(2).fill(['/translate/lines', { lines: [target], from, to }]));
    });
  }
}
