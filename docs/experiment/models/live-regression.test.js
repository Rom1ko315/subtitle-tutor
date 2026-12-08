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
