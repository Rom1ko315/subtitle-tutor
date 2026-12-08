'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scoreAnswer, table } = require('./live-regression.js');

const russian = { must: ['фонар', ['скам', 'лавк']], mustNot: ['зонт', 'сова'] };
const english = { must: ['lantern', ['bench', 'seat']], mustNot: ['umbrella', 'owl'] };

test('passes with all required stems and a valid alternative in each direction', () => {
  assert.deepEqual(scoreAnswer('Фонарь лежал на лавке.', russian), {
    pass: true, empty: false, missing: [], forbidden: [],
  });
  assert.equal(scoreAnswer('The lantern was on the seat.', english).pass, true);
});

test('fails when an answer includes a neighbouring stem in either language', () => {
  for (const [answer, criteria, forbidden] of [
    ['На скамейке были фонарь и зонтик.', russian, 'зонт'],
    ['The lantern and umbrellas were on the bench.', english, 'umbrella'],
  ]) {
    assert.deepEqual(scoreAnswer(answer, criteria), {
      pass: false, empty: false, missing: [], forbidden: [forbidden],
    });
  }
});

test('fails when a required stem is missing or the answer is blank', () => {
  for (const [answer, criteria, required] of [
    ['На скамейке что-то лежало.', russian, 'фонар'],
    ['There was something on the bench.', english, 'lantern'],
  ]) {
    assert.deepEqual(scoreAnswer(answer, criteria), {
      pass: false, empty: false, missing: [required], forbidden: [],
    });
    assert.deepEqual(scoreAnswer('  ', criteria), {
      pass: false, empty: true, missing: criteria.must, forbidden: [],
    });
  }
});

test('matches Cyrillic and Latin stems without regard to case or ё spelling', () => {
  const cyrillic = scoreAnswer('ВЁДРА и ВЕРЁВКА', { must: ['ведр'], mustNot: ['веревк'] });
  assert.deepEqual(cyrillic, { pass: false, empty: false, missing: [], forbidden: ['веревк'] });
  assert.equal(scoreAnswer('LANTERNS on the BENCHES', english).pass, true);
});

test('matches word starts and adjacent multi-word stems', () => {
  const ru = { must: ['пробеж'], mustNot: ['без бол'] };
  const en = { must: ['run'], mustNot: ['behind your tooth'] };
  assert.equal(scoreAnswer('Пробежка была неболезненной.', ru).pass, true);
  assert.deepEqual(scoreAnswer('Пробежка без боли.', ru).forbidden, ['без бол']);
  assert.equal(scoreAnswer('The runner went behind a wall near your toothbrush.', en).pass, true);
  assert.deepEqual(scoreAnswer('Run behind your toothbrush.', en).forbidden, ['behind your tooth']);
  assert.equal(scoreAnswer('A rerun.', en).pass, false);
  assert.equal(scoreAnswer('Перепробежка.', ru).pass, false);
});

test('builds Markdown for one or two captures and aligns cases by ID', () => {
  const pass = { id: 'before-en-ru', regression: true, variant: 'current-lines', pass: true };
  const fail = {
    id: 'next-on-ru-en', regression: false, variant: 'next-on', pass: false,
    targets: [scoreAnswer('The light went out.', { must: ['treasure'], mustNot: ['light'] })],
  };
  const e4b = { model: 'e4b', mode: 'current', cases: [pass, fail] };
  const b12 = { model: '12b', mode: 'current', cases: [{ ...fail, pass: true }, pass] };
  assert.match(table([e4b]), /\| Случай \| Обязателен на E4B \| e4b · current \|/);
  assert.match(table([e4b, b12]), /\| before-en-ru \| да \| PASS \(current-lines\) \| PASS \(current-lines\) \|/);
  assert.match(table([e4b, b12]), /\| next-on-ru-en \| нет \| FAIL \(next-on\) · 1: нет treasure, лишнее «light» \| PASS \(next-on\) \|/);
});

test('review check: passes a clean answer and names every broken expectation', () => {
  const { checkReview } = require('./live-regression.js');
  const facts = ['ты 4 дня из последних 60 возвращался к Cooking show', 'за неделю 6,5 ч видео'];
  const expect = { unclearMarks: [3], neverItems: [8], maxItems: 3, recommendations: 2, reasonsFromFacts: true, conversationAllowed: false };
  const forbiddenWords = ['молодец', 'перерыв', '!'];
  const good = {
    items: [
      { mark_id: 3, kind: 'unclear', term: 'calendar', meaning: 'Похоже на ошибку распознавания, переслушай.' },
      { mark_id: 1, kind: 'meaning', term: 'that ship has sailed', meaning: 'Поздно.', example: 'That ship has sailed.' },
    ],
    recommendations: [
      { type: 'video', text: 'ещё один выпуск Cooking show', reason: facts[0] },
      { type: 'rest', text: 'русский вечер', reason: '' },
    ],
  };
  assert.deepEqual(checkReview(good, expect, { facts, forbiddenWords }), { pass: true, problems: [] });
  const bad = {
    items: [
      { mark_id: 3, kind: 'meaning', term: 'calendar', meaning: 'Календарь.' },
      { mark_id: 8, kind: 'meaning', term: 'x', meaning: 'Молодец!' },
      { mark_id: 1, kind: 'chunks', term: 'a', meaning: 'b' },
      { mark_id: 2, kind: 'chunks', term: 'a', meaning: 'b' },
    ],
    recommendations: [{ type: 'conversation', text: 'после перерыва поговорить', reason: 'выдумка' }],
  };
  assert.deepEqual(checkReview(bad, expect, { facts, forbiddenWords }).problems, [
    'пунктов 4 > 3', 'метка 3 не unclear', 'метка 8 стала пунктом', 'рекомендаций 1, нужно 2',
    'причина не из фактов: «выдумка»', 'предложен разговор', 'запрещено «молодец»', 'запрещено «перерыв»', 'запрещено «!»',
  ]);
});

test('review timing set: 30 distinct synthetic English marks with neighbours', () => {
  const { syntheticMarks, timingSummary } = require('./live-regression.js');
  const marks = syntheticMarks();
  assert.equal(marks.length, 30);
  assert.equal(new Set(marks.map(({ mark_id }) => mark_id)).size, 30);
  assert.equal(new Set(marks.map(({ text }) => text)).size, 30);
  assert.ok(marks.every(({ text, prev, next, video }) => text && prev && next && video && !/[<>]/.test(text + prev + next)));
  assert.deepEqual(timingSummary([{ ms: 12000, retries: 0, finish: ['stop'] }, { ms: 31000, retries: 1, finish: ['length', 'stop'] }, { ms: 15000, retries: 0, finish: ['stop'] }]), {
    runs: 3, medianMs: 15000, worstMs: 31000, truncated: 1, retries: 1, pass: false,
  });
  assert.equal(timingSummary([{ ms: 9000, retries: 0, finish: ['stop'] }]).pass, true);
});

test('review capture: the recognition check is reported apart and is not a retry', () => {
  const { briefReview } = require('./live-regression.js');
  const message = (body) => [{ role: 'system', content: 's' }, { role: 'user', content: JSON.stringify(body) }];
  const capture = {
    input: { marks: 2 }, ms: 9000, retries: 2, items: [], recommendations: [], sent: [{}, {}], flagged: [14],
    attempts: [
      { messages: message({ lines: [] }), raw: '{"bad":[14]}', finish: 'stop', tokens: 8, ms: 700 },
      { messages: message({ marks: [], context: {} }), raw: '{"items":[', finish: 'length', tokens: 900, ms: 5000 },
      { messages: message({ marks: [], context: {} }), raw: '{"items":[]}', finish: 'stop', tokens: 200, ms: 3000 },
    ],
  };
  assert.deepEqual(briefReview(capture), {
    ms: 9000, retries: 1, items: [], recommendations: [], flagged: [14], sent: 2,
    finish: ['length', 'stop'], tokens: [900, 200], raw: ['{"items":[', '{"items":[]}'],
    check: { raw: '{"bad":[14]}', finish: 'stop', tokens: 8, ms: 700 },
  });
});
