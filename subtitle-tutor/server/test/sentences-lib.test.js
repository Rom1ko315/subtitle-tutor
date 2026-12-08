'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildSentences, sentenceAt, nextToTranslate } = require('../../extension/lib/sentences.js');

const fixtures = {
  en: {
    rolling: ['The lamp broke. We fetched', 'a replacement.', '>> That was quick! We paid', 'the bill.'],
    speech: ['The lamp broke.', 'We fetched a replacement.', 'That was quick!', 'We paid the bill.'],
    punctuated: ['Mr. Vale moved to the U.S. and bought 3.5 acres.', 'J. K. Bell kept seeds, e.g. rye…', 'She asked, “Ready?!”', 'He yelled (Run!)', 'Then we left.'],
    splitAbbreviation: ['Send samples, e.', 'g. dried herbs.'],
    extraAbbreviations: 'Read ch. 5 and file No. 3.',
    distantPunctuation: 'okay.',
    unpunctuated: 'we went down to the old mill where larks settle on the roof every evening and sing until moonrise',
    tags: ['[Music]', 'they bought [ __ ] yesterday'],
  },
  ru: {
    rolling: ['Лампа разбилась. Мы нашли', 'ей замену.', '>> Вот это быстро! Мы оплатили', 'счёт.'],
    speech: ['Лампа разбилась.', 'Мы нашли ей замену.', 'Вот это быстро!', 'Мы оплатили счёт.'],
    punctuated: ['В 1990 г. он пересчитал 3.5 тонны ржи.', 'А. С. Волин взял крупу, муку и т. д. для склада.', 'Он сказал, т. е. прошептал: «Стой…»', 'Она спросила [Уходим?!]', 'Потом мы ушли.'],
    splitAbbreviation: ['Он исправил запись, т.', 'е. заменил дату.'],
    extraAbbreviations: 'В 1990г. он изучал XX в. и нашёл рукопись.',
    distantPunctuation: 'ладно.',
    unpunctuated: 'мы спустились к старой мельнице где жаворонки садятся на крышу каждый вечер и поют до восхода луны над полями',
    tags: ['[Музыка]', 'вчера они купили [ __ ]'],
  },
};

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);
}

for (const [lang, fixture] of Object.entries(fixtures)) {
  const build = (lines) => buildSentences(lines, { lang });
  const texts = (sentences) => sentences.map(({ text }) => text);
  const words = fixture.unpunctuated.split(' ');

  test(`${lang}: rolls overlapping JSON3 cues into sentences with interpolated times`, () => {
    const [opening, continuation, speaker, ending] = fixture.rolling;
    const sentences = build([
      { start: 5, end: 9.5, text: opening },
      { start: 7, end: 11, text: continuation },
      { start: 9, end: 13.5, text: speaker },
      { start: 11, end: 13, text: ending },
    ]);
    assert.deepEqual(texts(sentences), fixture.speech);
    close(sentences[0].start, 5);
    close(sentences[0].end, 5 + 2 * fixture.speech[0].length / opening.length);
    close(sentences[1].start, 5 + 2 * (fixture.speech[0].length + 1) / opening.length);
    close(sentences[1].end, 9);
    close(sentences[3].end, 13);
    assert.ok(sentences.slice(1).every(({ start }, i) => start >= sentences[i].end));
  });

  test(`${lang}: speaker marks force cuts without surviving in the text`, () => {
    const left = words.slice(0, 3).join(' ');
    const right = words.slice(3, 8).join(' ');
    assert.deepEqual(texts(build([{ start: 2, end: 5, text: `${left} >> ${right}` }])), [left, right]);
  });

  test(`${lang}: keeps abbreviations, decimals and initials and includes punctuation closers`, () => {
    const sentences = build([{ start: 0, end: 10, text: fixture.punctuated.join(' ') }]);
    assert.deepEqual(texts(sentences), fixture.punctuated);
    assert.deepEqual(texts(build(fixture.splitAbbreviation.map((text, start) => ({ start, text })))),
      [fixture.splitAbbreviation.join(' ')]);
  });

  test(`${lang}: distinguishes extra abbreviations from sentence endings`, () => {
    const line = (text) => [{ start: 0, end: 5, text }];
    assert.deepEqual(texts(build(line(fixture.extraAbbreviations))), [fixture.extraAbbreviations]);
    if (lang === 'en') {
      const text = 'Read CH. 5 and file no. 3.';
      assert.deepEqual(texts(build(line(text))), [text]);
    }
    const [opening, capital, lower] = lang === 'en'
      ? ['The note said', 'Then we left.', 'and we left.']
      : ['В письме было', 'Потом мы ушли.', 'и мы ушли.'];
    for (const abbreviation of ['U.S.', 'a.m.', 'p.m.', 'etc.']) {
      const first = `${opening} ${abbreviation}`;
      assert.deepEqual(texts(build(line(`${first} ${capital}`))), [first, capital]);
      assert.deepEqual(texts(build(line(`${first} ${lower}`))), [`${first} ${lower}`]);
      assert.deepEqual(texts(build(line(`${first} 5 ${lower}`))), [`${first} 5 ${lower}`]);
    }
  });

  test(`${lang}: distinguishes counts, single initials and sentence-final words`, () => {
    const cases = lang === 'en' ? [
      ['We found approx. 5 samples.'],
      ['We chose plan B.', 'Then we left.'],
      ['We met Smith J. Brown.'],
      ['J. Brown arrived.'],
      ['We left on the 1st.', 'Then we called.'],
      // Known limitation: U.S. Army is ambiguous without a dictionary.
      ['He joined the U.S.', 'Army in 2003'],
    ] : [
      ['На площади было 5 тыс. человек.'],
      ['Билет стоил несколько тыс. рублей.'],
      ['Там живёт 1 млн. человек и тратится 2 млрд. рублей.'],
      ['Мы встретились в г. Москве на ул. Ленина.'],
      ['Это было в 1990 г.', 'Потом всё изменилось.'],
      ['Весит 5 г.', 'Потом…'],
      ['Это было в 1990г.', 'Потом всё изменилось.'],
      ['Это было в 1990 г. после переезда.'],
      ['Весит 5 г. без упаковки.'],
      ['Собрали 5 тыс.', 'Потом ещё.'],
      ['Собрали 5 млн.', 'Потом ещё.'],
      ['Собрали 5 млрд.', 'Потом ещё.'],
      ['Собрали 5 тыс. 200 рублей.'],
      ['Собрали 5 млн. 200 тысяч рублей.'],
      ['Собрали 5 млрд. 200 миллионов рублей.'],
      ['Мы выбрали план Б.', 'Потом ушли.'],
      ['Мы нашли запись «Пушкин А. Сергеевич».'],
      ['А. Пушкин приехал.'],
      ['Я всё рассказал им.', 'Они ничего не ответили.'],
    ];
    for (const expected of cases) {
      assert.deepEqual(texts(build([{ start: 0, end: 5, text: expected.join(' ') }])), expected);
    }
  });

  test(`${lang}: unpunctuated speech cuts at a pause of 0.8 seconds and at the 20-word line boundary`, () => {
    const line = (start, end, len) => ({ start, end, text: words.slice(0, len).join(' ') });
    const lines = [
      line(0, 1, 5), line(1.79, 3, 5),
      line(3.8, 4.8, 5), line(4.8, 5.8, 5), line(5.8, 6.8, 5), line(6.8, 7.8, 5),
      line(7.8, 8.8, 2),
    ];
    const sentences = build(lines);
    assert.deepEqual(texts(sentences), [lines.slice(0, 2), lines.slice(2, 6), lines.slice(6)]
      .map((group) => group.map(({ text }) => text).join(' ')));
    assert.deepEqual(sentences.map(({ start, end }) => [start, end]), [[0, 3], [3.8, 7.8], [7.8, 8.8]]);
  });

  test(`${lang}: a pause cuts even after fewer than four words and time cuts respect 12 seconds`, () => {
    const line = (start, end, len) => ({ start, end, text: words.slice(0, len).join(' ') });
    const lines = [line(0, 1, 2), line(2, 4, 3), line(4, 8, 4), line(8, 12, 4), line(12, 16, 5)];
    const sentences = build(lines);
    assert.deepEqual(texts(sentences), [lines[0].text, lines.slice(1, 4).map(({ text }) => text).join(' '), lines[4].text]);
    assert.deepEqual(sentences.map(({ start, end }) => [start, end]), [[0, 1], [2, 12], [12, 16]]);
  });

  test(`${lang}: a terminal cue at 12 seconds does not erase the pause from 4 to 6 seconds`, () => {
    const text = words.slice(0, 5).join(' ');
    const lines = [[0, 2], [2, 4], [6, 8], [8, 10], [10, 12]]
      .map(([start, end]) => ({ start, end, text }));
    lines.push({ start: 12, end: 13, text: fixture.distantPunctuation });
    const sentences = build(lines);
    assert.deepEqual(sentences.map(({ start, end }) => [start, end]), [[0, 4], [6, 13]]);
    assert.equal(sentences[0].text, `${text} ${text}`);
  });

  test(`${lang}: waits for the 20-word cue boundary in unpunctuated speech`, () => {
    const text = words.slice(0, 9).join(' ');
    const lines = Array.from({ length: 4 }, (_, start) => ({ start, end: start + 1, text }));
    assert.deepEqual(texts(build(lines)), [[text, text, text].join(' '), text]);
  });

  test(`${lang}: fits four words before the duration cap when a cue boundary is too early`, () => {
    const first = words.slice(0, 2).join(' ');
    const next = words.slice(2, 10).join(' ');
    const sentences = build([{ start: 0, end: 8, text: first }, { start: 8, end: 15, text: next }]);
    assert.deepEqual(texts(sentences), [words.slice(0, 4).join(' '), words.slice(4, 10).join(' ')]);
    assert.ok(sentences.every(({ start, end }) => end - start <= 12));
  });

  test(`${lang}: distant punctuation does not disable the 20-word cut in a 60-word sentence`, () => {
    const maximum = lang === 'en' ? 30 : 25;
    const lines = Array.from({ length: 12 }, (_, i) => ({
      start: i, end: i + 2, text: words.slice(0, 5).join(' ') + (i === 11 ? '.' : ''),
    }));
    const sentences = build(lines.slice().reverse());
    assert.equal(texts(sentences).join(' '), lines.map(({ text }) => text).join(' '));
    assert.equal(sentences[0].text.split(' ').length, 20);
    assert.ok(sentences.every(({ start, end, text }) =>
      Number.isInteger(start) && Number.isInteger(end) && end - start <= 12 && text.split(' ').length <= maximum));
    const slow = build(lines.map(({ start, end, text }) => ({ start: start * 3, end: end * 3, text })));
    assert.ok(slow.every(({ start, end }) => end - start <= 12 && start % 3 === 0 && end % 3 === 0));
    assert.equal(slow[0].end, 12);
  });

  test(`${lang}: nearby terminal punctuation permits the language-specific word cap`, () => {
    const maximum = lang === 'en' ? 30 : 25;
    const group = words.slice(0, 7).join(' ');
    const lines = [
      { start: 0, end: 1, text: `${fixture.distantPunctuation} ${group}` },
      { start: 1, end: 2, text: group },
      { start: 2, end: 3, text: words.slice(0, 6).join(' ') },
      { start: 3, end: 4, text: words.slice(0, maximum - 20).join(' ') },
      { start: 4, end: 5, text: fixture.distantPunctuation },
    ];
    const sentences = build(lines);
    assert.equal(sentences[0].text, fixture.distantPunctuation);
    assert.equal(sentences[1].end, 4);
    assert.equal(sentences[1].text.split(' ').length, maximum);
    assert.equal(sentences[2].text, fixture.distantPunctuation);
  });

  test(`${lang}: preserves text and positive spans when cues have duplicate starts`, () => {
    const sentences = build(fixture.speech.slice(0, 3).map((text, i) => ({
      start: i < 2 ? 0 : 2, end: i < 2 ? 2 : 4, text,
    })));
    assert.equal(texts(sentences).join(' '), fixture.speech.slice(0, 3).join(' '));
    assert.ok(sentences.every(({ start, end }, i) => start < end && (i === 0 || start >= sentences[i - 1].end)));
  });

  test(`${lang}: breaks an oversized single cue without losing text`, () => {
    const text = [...words.slice(0, 17), '—', ...words.slice(17), ...words].join(' ');
    const sentences = build([{ start: 0, end: 23, text }]);
    assert.equal(texts(sentences).join(' '), text);
    assert.ok(sentences.length > 1);
    assert.ok(sentences.every(({ start, end, text }) => end - start <= 12 && text.split(' ').length >= 4));
  });

  test(`${lang}: skips non-speech cues and keeps standalone and embedded censored words`, () => {
    const [tag, speech] = fixture.tags;
    const sentences = build([
      { start: 0, end: 1, text: tag }, { start: 1, end: 2, text: '>> ♪' },
      { start: 2, end: 3, text: speech }, { start: 3, end: 4, text: '[ __ ]' },
    ]);
    assert.deepEqual(sentences, [{ start: 2, end: 4, text: speech + ' [ __ ]' }]);
  });

  const timeline = fixture.speech.map((text, i) => ({ start: [1, 2.2, 7, 62][i], end: [2, 3, 8, 64][i], text }));

  test(`${lang}: finds the active sentence at the boundaries and after seeks`, () => {
    for (const [time, index] of [[0.89, -1], [0.9, 0], [1.5, 0], [2, 0], [2.19, 1], [2.2, 1],
      [3.5, 1], [3.51, -1], [5, -1], [6.9, 2], [62.5, 3], [1, 0], [7.5, 2], [NaN, -1]]) {
      assert.equal(sentenceAt(timeline, time), index, `time ${time}`);
    }
    assert.equal(sentenceAt([], 1), -1);
  });

  test(`${lang}: holds through short gaps and only 0.5 seconds into long gaps`, () => {
    for (const gap of [0.6, 1.4, 1.5, 1.6, 3]) {
      const next = 2 + gap;
      const pair = [{ start: 1, end: 2, text: fixture.speech[0] },
        { start: next, end: next + 1, text: fixture.speech[1] }];
      const early = next - 0.1;
      assert.equal(sentenceAt(pair, 2.49), 0);
      assert.equal(sentenceAt(pair, early - 0.001), gap <= 1.5 ? 0 : -1);
      assert.equal(sentenceAt(pair, early), 1);
      assert.equal(sentenceAt(pair, next), 1);
      if (gap > 1.5) {
        assert.equal(sentenceAt(pair, 2.5), 0);
        assert.equal(sentenceAt(pair, 2.501), -1);
      }
    }
  });

  test(`${lang}: prefetch starts at playback, skips done sentences and respects the horizon`, () => {
    const done = new Set();
    const next = (time, horizon) => nextToTranslate(timeline, time, (i) => done.has(i), horizon);
    assert.equal(next(1.5), 0);
    done.add(0);
    assert.equal(next(1.5), 1);
    done.add(1);
    assert.equal(next(1.5, 5), -1);
    assert.equal(next(1.5, 5.5), 2);
    assert.equal(next(5), 2);
    done.add(2);
    assert.equal(next(1.5), -1);
    assert.equal(next(2), 3);
    assert.equal(next(62.1), 3);
    done.delete(0);
    assert.equal(next(1.5), 0);
    assert.equal(next(62.1), 3);
    done.add(3);
    assert.equal(next(62.1), -1);
    assert.equal(nextToTranslate([], 0, () => false), -1);
  });
}
