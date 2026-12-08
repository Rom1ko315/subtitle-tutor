'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { checkOne, suspects } = require('../translate-check');

const models = path.resolve(__dirname, '../../../docs/experiment/models');
const files = fs.readdirSync(models).filter((file) => /^(?:e4b|12b)(?:-t0.*)?\.json$/.test(file));
// Exclude experiment answers with awkward phrasing, changed meaning or literal idioms.
const excluded = new Set([
  'Честно говоря, это было давно назрело.',
  'Но как говорится — без боли нет ничего.',
  'Но как говорится — без боли нет ничего хорошего.',
  'С чего начать: как я на самом деле накопил денег для прыжка.',
  'С чего начать: как я накопил на этот прыжок.',
  "We didn't get home until three in the morning.",
]);
const shortPairs = {
  'en>ru': [['Uh-huh.', 'Ага.'], ['Break a leg!', 'Ни пуха ни пера!'], ['Okay.', 'Ладно.']],
  'ru>en': [['Ну и ладно.', 'Oh well.']],
};
const numberPairs = {
  'en>ru': [
    ['It costs $1,500.', '1500 долларов'],
    ['I have 2 kids.', 'двое детей'],
    ['See you at 10 PM.', 'в 22:00'],
    ['in the 21st century', 'в XXI веке'],
    ['Since 9/11.', 'После 11 сентября.'],
  ],
  'ru>en': [['Это стоит 1000 рублей.', '1,000 rubles']],
};

test('natural translations pass individually and in both directions as batches', () => {
  const distinct = new Set();
  for (const [direction, pairs] of Object.entries(shortPairs)) {
    const [from, to] = direction.split('>');
    const recordedBatches = files.map((file) => {
      const { input, lines } = require(path.join(models, file)).translate[direction];
      return input.map((source, i) => [source, lines[i]]).filter(([, tr]) => !excluded.has(tr));
    });
    const good = [...pairs, ...numberPairs[direction]];
    for (const batch of [...recordedBatches, good]) {
      for (const [src, tr] of batch) {
        if (batch !== good) distinct.add(JSON.stringify([src, tr]));
        assert.ok(tr, src);
        assert.equal(checkOne(src, tr, from, to), null, `${src} → ${tr}`);
        assert.deepEqual(suspects([src], [tr], from, to), [], `${src} → ${tr}`);
      }
      assert.deepEqual(suspects(batch.map(([src]) => src), batch.map(([, tr]) => tr), from, to), [], JSON.stringify(batch));
    }
  }
  assert.ok(distinct.size >= 40, `only ${distinct.size} distinct experiment pairs`);
});

test('normalizes grouping separators on either side while keeping fractional digits', () => {
  for (const separator of [',', ' ', '\u00a0', '\u202f', '.']) {
    const grouped = `1${separator}234${separator}567`;
    assert.equal(checkOne(`About ${grouped} books`, 'Около 1234567 книг', 'en', 'ru'), null);
    assert.equal(checkOne('Около 1234567 книг', `About ${grouped} books`, 'ru', 'en'), null);
  }
  assert.equal(checkOne('It cost 12.50 dollars.', 'Это стоило 1250 долларов.', 'en', 'ru'), 'numbers');
  assert.equal(checkOne('Это стоило 12,50 доллара.', 'It cost 1250 dollars.', 'ru', 'en'), 'numbers');
});

test('flags long and missing E4B answers from the controller reproduction', () => {
  const sources = [
    "passing math they'd understand what a triangle is school however was different it was a fully",
    'public school as opposed to private school or academy fully integrated into the Akron public',
    "school system and operated as such only that it's got over a hundred of LeBron's game worn shoes",
    'inside and over a million dollars a year in extra funding this was history in the making in a',
    "regular public school LeBron James became the principal uh-huh but seriously in America there hasn't",
    'been a large scale project like this',
  ];
  const translations = [
    'Проходя математику, они понимали, что такое треугольник в школе, однако она была другой - это была полностью',
    'государственная школа, а не частная или академия, полностью интегрированная в систему государственных школ Акрона и работавшая как таковая. Единственное, что там более сотни кроссовок Леброна с игрового поля',
    'внутри и миллион долларов дополнительного финансирования в год - это была история, которая только начиналась в обычной государственной школе. Леброн Джеймс стал директором... да-да, но серьёзно, в Америке не было такого масштабного проекта',
  ];
  assert.deepEqual(sources.map((src, i) => checkOne(src, translations[i], 'en', 'ru')),
    [null, 'long', 'long', 'empty', 'empty', 'empty']);
  assert.deepEqual(suspects(sources, translations, 'en', 'ru'), [1, 2, 3, 4, 5]);
});

const cases = [
  {
    from: 'en', to: 'ru',
    sources: ['The bus stopped at the station.', 'We had another hour before the train.', 'We bought coffee for the trip.'],
    merged: [
      'Автобус остановился на вокзале, когда до отправления нашего поезда оставался ещё целый час.',
      'Мы купили кофе в дорогу.',
      '',
    ],
    double: ['I wanted another cup of tea.', 'Я хотел заказать себе ещё одну чашку горячего чая, чтобы согреться.'],
    missingNumber: ['There were over 100 shoes.', 'Там была целая коллекция обуви.'],
    keptNumber: ['There were over 100 shoes.', 'Там было больше 100 пар обуви.'],
    neighbours: ['It was a fully integrated public school.', 'There were more than a hundred pairs of shoes.'],
    repeated: [
      'государственной школой, а не частной или академией, полностью интегрированной в систему государственных школ Акрона',
      'государственной школой, а не частной или академией, полностью интегрированной в систему государственных школ Акрона',
    ],
    sounds: ['♪', '[Music]'],
  },
  {
    from: 'ru', to: 'en',
    sources: ['Автобус остановился на вокзале.', 'До поезда оставался ещё целый час.', 'Мы купили кофе в дорогу.'],
    merged: [
      'The bus stopped at the station with a whole hour still to go before our train was due to depart.',
      'We bought coffee for the trip.',
      '',
    ],
    double: ['Я хотел ещё чашку чая.', 'I wanted to order another cup of hot tea to warm up.'],
    missingNumber: ['Там было больше 100 пар обуви.', 'There was a whole collection of shoes.'],
    keptNumber: ['Там было больше 100 пар обуви.', 'There were over 100 pairs of shoes.'],
    neighbours: ['Школа была государственной.', 'Внутри было больше сотни пар обуви.'],
    repeated: ['A fully integrated public school', 'A fully integrated public school!'],
    sounds: ['♪', '[Музыка]'],
  },
];

for (const { from, to, sources, merged, double, missingNumber, keptNumber, neighbours, repeated, sounds } of cases) {
  test(`${from}>${to}: rejects merged, short, overlong, empty and missing-number answers`, () => {
    assert.deepEqual(suspects(sources, merged, from, to), [0, 2]);
    assert.equal(checkOne(...double, from, to), 'long');
    assert.equal(checkOne(sources.join(' '), 'OK', from, to), 'short');
    assert.equal(checkOne(...missingNumber, from, to), 'numbers');
    assert.equal(checkOne(...keptNumber, from, to), null);
    assert.equal(checkOne(sources[0], '  ', from, to), 'empty');
    assert.deepEqual(suspects(sounds, ['', ''], from, to), []);
  });

  test(`${from}>${to}: checks near-duplicate neighbours and allows real repeats`, () => {
    const source = neighbours.map((line) => line.repeat(3));
    assert.deepEqual(source.map((line, i) => checkOne(line, repeated[i], from, to)), [null, null]);
    assert.deepEqual(suspects(source, repeated, from, to), [0, 1]);
    assert.deepEqual(suspects([source[0], source[0]], repeated, from, to), []);
  });
}
