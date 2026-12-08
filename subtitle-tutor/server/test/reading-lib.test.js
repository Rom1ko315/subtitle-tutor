'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { languageTag, detectLanguage } = require('../../extension/lib/lang-detect');
const { readingSentence } = require('../../extension/lib/reading-sentence');

test('page language tags normalize to a two-letter code when available', () => {
  assert.equal(languageTag(' EN-gb '), 'en');
  assert.equal(languageTag('ru-Cyrl-RU'), 'ru');
  assert.equal(languageTag('und'), '');
  assert.equal(languageTag(''), '');
});

test('detects untagged English and filters Russian and other Latin-script text', () => {
  assert.equal(detectLanguage('We can read the story and see what the author is trying to say.'), 'en');
  assert.equal(detectLanguage('Это обычный текст на русском языке, в котором нет английских слов.'), 'ru');
  assert.equal(detectLanguage('Un texte français avec plusieurs mots et des phrases simples.'), 'unknown');
  assert.equal(detectLanguage('123 456'), 'unknown');
});

test('mixed text requires both mostly Latin letters and enough English stopwords', () => {
  assert.equal(detectLanguage('The new chapter is ready, and you can read it on the website. Спасибо!'), 'en');
  assert.equal(detectLanguage('А теперь поговорим о самой большой проблеме. The problem is here.'), 'ru');
  assert.equal(detectLanguage('Привет! This is the text you can read here, with a few words on the page.'), 'en');
  assert.equal(detectLanguage('Subtitle Tutor Chromium Markdown SQLite discussion example'), 'unknown');
  assert.equal(detectLanguage('я'.repeat(5000) + ' This is an English sentence.'), 'ru');
  assert.equal(detectLanguage('Half Latin half: это русский текст, the end.'), 'unknown');
});

function around(text, term, start = text.indexOf(term)) {
  return readingSentence(text, start, start + term.length);
}

test('takes the containing sentence by offset, including punctuation and the final fragment', () => {
  const text = 'Find the marker. “The marker is here!” The closing fragment';
  assert.equal(around(text, 'marker', text.lastIndexOf('marker')), '“The marker is here!”');
  assert.equal(around(text, 'closing'), 'The closing fragment');
  assert.equal(around('Начало. Здесь нужное слово. Конец.', 'слово'), 'Здесь нужное слово.');
  assert.equal(readingSentence(text, 16, 16), '');
});

test('caps long context around the selected term near either end or the middle', () => {
  const text = 'At first ' + 'surrounding words '.repeat(60) + 'the middle ' +
    'more surrounding words '.repeat(60) + 'and finally the end.';
  for (const term of ['first', 'the middle', 'finally the end']) {
    const context = around(text, term);
    assert.ok(context.length <= 400);
    assert.ok(context.includes(term));
  }
});

function span(text, from, to) {
  const start = text.indexOf(from);
  return readingSentence(text, start, text.indexOf(to, start) + to.length);
}

test('a multi-sentence selection spans from the first to the last touched sentence (EN)', () => {
  const text = 'First one. Mr. Smith met Dr. Jones today. They talked for hours! Then they left.';
  assert.equal(around(text, 'Smith'), 'Mr. Smith met Dr. Jones today.');
  assert.equal(span(text, 'Jones', 'talked'), 'Mr. Smith met Dr. Jones today. They talked for hours!');
  assert.equal(span(text, 'one', 'Mr'), 'First one. Mr. Smith met Dr. Jones today.');
  assert.equal(around('Mrs. Brown said hi.  Bye.', 'Brown'), 'Mrs. Brown said hi.');
});

test('a multi-sentence selection spans whole sentences and keeps «т. е.» together (RU)', () => {
  const text = 'Начало. Это, т. е. пример, важно. Вторая фраза тут. Конец.';
  assert.equal(around(text, 'пример'), 'Это, т. е. пример, важно.');
  assert.equal(span(text, 'пример', 'Вторая'), 'Это, т. е. пример, важно. Вторая фраза тут.');
});

test('a long multi-sentence selection is capped at 400 chars on word boundaries', () => {
  const words = Array.from({ length: 150 }, (_, i) => 'word' + i);
  const text = 'Intro here. ' + words.slice(0, 75).join(' ') + '. ' + words.slice(75).join(' ') + '. Outro.';
  const context = span(text, 'word40', 'word90');
  assert.ok(context.length <= 400, String(context.length));
  assert.ok(context.includes('word40'));
  assert.ok((' ' + text + ' ').includes(' ' + context + ' '), context);
  const whitespace = 'One sentence\n      with   layout\twhitespace. Next.';
  assert.equal(around(whitespace, 'layout'), 'One sentence with layout whitespace.');
});

test('a selection in a 1 MB block returns its sentence in under 100 ms (EN and RU)', () => {
  for (const [filler, sentence, term] of [
    ['Some words go here.\n   And more text follows. ', 'Mr. Smith found the hidden phrase today.', 'hidden phrase'],
    ['Тут идут слова.\n   И ещё немного текста. ', 'Это, т. е. нужная фраза, стоит тут.', 'нужная фраза'],
  ]) {
    const half = filler.repeat(Math.ceil(500_000 / filler.length));
    const text = half + sentence + ' ' + half;
    assert.ok(text.length >= 1_000_000);
    const started = performance.now();
    const result = around(text, term, half.length + sentence.indexOf(term));
    const elapsed = performance.now() - started;
    assert.equal(result, sentence);
    assert.ok(elapsed < 100, `${Math.round(elapsed)} ms`);
  }
});
