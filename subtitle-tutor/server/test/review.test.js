'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { after, before, beforeEach, describe, test } = require('node:test');

const fixture = require('../../../docs/experiment/models/fixtures/live-regression-review.json');

let tmp, app, db, lm, review, pool, server, url, promptFile;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-review-'));
  process.env.ST_DATA_DIR = tmp;
  process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
  process.env.ST_LOG_DIR = path.join(tmp, 'logs');
  promptFile = path.join(tmp, 'review-prompt.md');
  ({ app } = require('../server'));
  ({ db } = require('../learning/db'));
  lm = require('../lmstudio');
  review = require('../learning/review');
  pool = require('../learning/pool');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

beforeEach(async () => {
  delete process.env.ST_REVIEW_PROMPT;
  db?.exec('DELETE FROM marks; DELETE FROM reviews; DELETE FROM pool; DELETE FROM pool_examples; DELETE FROM watch_log;');
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db?.close();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
});

async function request(route, body, status = 200) {
  const options = { signal: AbortSignal.timeout(10000) };
  if (body !== undefined) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await fetch(url + route, options);
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json));
  return json;
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const UNCLEAR = 'Похоже на ошибку распознавания, переслушай.';

function insertMark(fields = {}) {
  const row = {
    created_at: minutesAgo(10), kind: 'video', t: 30, text: 'Synthetic line', prev: 'Before.', next: 'After.',
    source: 'youtube', video_id: 'yt:aaaaaaaaaaa', channel: 'Channel A', title: 'Video A',
    url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', lang: 'en', term: '', text_lang: null,
    alt_text: null, alt_lang: null, ...fields,
  };
  const columns = Object.keys(row);
  const { id } = db.prepare(`INSERT INTO marks (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) RETURNING id`)
    .get(...columns.map((key) => row[key]));
  return id;
}

const reviewedIds = () => db.prepare('SELECT id FROM marks WHERE reviewed_at IS NOT NULL ORDER BY id').all().map(({ id }) => id);
const poolTerms = () => db.prepare('SELECT term_norm, origin, mark_id FROM pool ORDER BY term_norm').all()
  .map((row) => ({ ...row }));
const userInput = (messages) => JSON.parse(messages.at(-1).content);
const sorted = (list) => list.slice().sort((a, b) => a - b);

function answer(body) {
  return { text: typeof body === 'string' ? body : JSON.stringify(body) };
}

// The review makes two model calls: the recognition check ({lines}) and the review ({marks, context}).
const isCheck = (messages) => Object.hasOwn(userInput(messages), 'lines');
function mockModel(t, reviewReply, check = async () => answer({ bad: [] })) {
  const checks = [];
  let reviews = 0;
  t.mock.method(lm, 'chat', async (messages, options) => {
    if (isCheck(messages)) {
      checks.push({ input: userInput(messages), options, system: messages[0].content });
      return check(messages, options);
    }
    reviews++;
    return reviewReply(messages, options);
  });
  return { mock: { callCount: () => reviews }, checks };
}

const twoRecs = [
  { type: 'video', text: 'ещё один выпуск Channel A', reason: 'x' },
  { type: 'rest', text: 'русский вечер', reason: 'x' },
];

// Pure-core stub: ask(system, user, signal, options) → raw text.
const stubAsk = ({ bad = [], reply }) => async (_system, user, _signal, options) =>
  options?.task === 'review-check' ? JSON.stringify({ bad }) : JSON.stringify(typeof reply === 'function' ? reply(JSON.parse(user)) : reply);

// ---------------------------------------------------------------- pure core

describe('suspect detector', () => {
  test('on the fixture with `suspect` removed flags only the recognition error', () => {
    const marks = fixture.cases[0].input.marks.map(({ suspect, ...mark }) => mark);
    assert.deepEqual(marks.filter(review.isSuspect).map(({ mark_id }) => mark_id), [3]);
  });

  test('a near-identical YouTube line is not suspect; another language or a missing alt is not compared', () => {
    const base = { text: 'could you have it done by friday', text_lang: 'en' };
    assert.equal(review.isSuspect({ ...base, alt_text: 'Could you have it done by Friday?', alt_lang: 'en' }), false);
    assert.equal(review.isSuspect({ ...base, alt_text: 'the dragon ate a potato in paris', alt_lang: 'en' }), true);
    assert.equal(review.isSuspect({ ...base, alt_text: 'не могли бы вы сделать это к пятнице', alt_lang: 'ru' }), false);
    assert.equal(review.isSuspect({ ...base, alt_text: 'the dragon ate a potato in paris', alt_lang: null }), false);
    assert.equal(review.isSuspect({ ...base, alt_text: '' }), false);
    assert.equal(review.isSuspect({ text: base.text, lang: 'en-US', alt_text: 'the dragon ate a potato', alt_lang: 'en' }), true);
  });
});

describe('selection', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');
  const at = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const yt = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
  const row = (id, fields = {}) => ({ id, created_at: at(10), text: 'line ' + id, source: 'youtube', lang: 'en', url: yt, ...fields });

  test('only young YouTube marks still waiting for late text are held back, for 30 s', () => {
    const rows = [
      row(9, { created_at: at(0.2), text: '' }),
      row(8, { created_at: at(0.2), source: 'asr' }),
      row(7, { created_at: at(0.2), source: 'asr', alt_text: 'line 7' }),
      row(6, { created_at: at(0.2), text: '', url: 'https://example.com/video' }),
      row(5, { created_at: at(0.2), text: '', url: 'https://youtu.be/aaaaaaaaaaa' }),
      row(4, { created_at: at(0.6), text: '' }),
      row(3, { created_at: at(0.6), source: 'asr' }),
    ];
    const picked = review.selectMarks(rows, now);
    assert.equal(picked.waiting, 3);
    assert.deepEqual(picked.model.map(({ id }) => id), [7, 3]);
    assert.deepEqual(picked.stamp.map(({ id }) => id), [7, 6, 4, 3]);
    assert.deepEqual(picked.blind.map(({ id }) => id), [6, 4]);
  });

  test('marks older than 24 h are stamped silently; only recent English ones go to the model, newest first, ≤30', () => {
    const rows = [];
    for (let id = 45; id >= 1; id--) {
      if (id === 45) rows.push(row(id, { lang: 'ru', text: 'русская строка' }));
      else if (id === 44) rows.push(row(id, { lang: '', text_lang: 'en-GB' }));
      else if (id <= 3) rows.push(row(id, { created_at: at(25 * 60) }));
      else rows.push(row(id));
    }
    const picked = review.selectMarks(rows, now);
    assert.equal(picked.model.length, 30);
    assert.deepEqual(picked.model.slice(0, 2).map(({ id }) => id), [44, 43]);
    assert.deepEqual(picked.extra.map(({ id }) => id), [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    assert.equal(picked.stamp.length, 45);
    assert.deepEqual(picked.old.map(({ id }) => id), [3, 2, 1]);
    assert.ok(!picked.model.some(({ id }) => id === 45));
  });

  test('blind marks: all recent English or unknown-language ones, at most 10; others are stamped silently', () => {
    const rows = [];
    for (let id = 14; id >= 1; id--) rows.push(row(id, { text: '', source: 'none', lang: id === 14 ? 'ru' : id === 13 ? '' : 'en' }));
    rows.push(row(0, { text: '', source: 'none', created_at: at(25 * 60) }));
    const picked = review.selectMarks(rows, now);
    assert.deepEqual(picked.blind.map(({ id }) => id), [13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
    assert.equal(picked.stamp.length, 15);
  });

  test('without any language tag the text decides; unknown language is stamped silently', () => {
    const rows = [
      row(4, { lang: '', text_lang: null, text: 'Hold your horses, buddy.' }),
      row(3, { lang: null, text: 'Привет, как дела?' }),
      row(2, { lang: '', text: '12:30 — 45' }),
      row(1, { lang: 'ru', text: 'Hold your horses.' }),
    ];
    const picked = review.selectMarks(rows, now);
    assert.deepEqual(picked.model.map(({ id }) => id), [4]);
    assert.deepEqual(picked.stamp.map(({ id }) => id), [4, 3, 2, 1]);
  });
});

describe('model input', () => {
  test('keeps every string within its cap, strips angle brackets and drops the oldest marks over 12 000 chars', () => {
    const long = (n, ch) => (ch + ' <b>x</b> ').repeat(200).slice(0, n);
    const marks = Array.from({ length: 30 }, (_, i) => ({
      id: 100 - i, text: long(400, 'text'), prev: long(400, 'prev'), next: long(400, 'next'), source: 'asr',
      alt_text: long(400, 'alt'), channel: long(100, 'chan'), title: long(100, 'title'), term: i === 0 ? 'take <off>' : '',
      kind: i === 0 ? 'word' : 'video',
    }));
    const { user, marks: sent } = review.buildInput(marks, {
      facts: ['за два месяца ты возвращался к <Chan> в 4 разных днях'], channels: ['<Chan>'], conversationAllowed: false, afterPause: false,
    });
    assert.ok(user.length <= 12000, String(user.length));
    assert.doesNotMatch(user, /[<>]/);
    const input = JSON.parse(user);
    assert.ok(input.marks.length >= 5 && input.marks.length < 30);
    assert.deepEqual(input.marks.map(({ mark_id }) => mark_id), marks.slice(0, input.marks.length).map(({ id }) => id));
    assert.deepEqual(sent.map(({ id }) => id), input.marks.map(({ mark_id }) => mark_id));
    for (const mark of input.marks) {
      assert.ok(mark.text.length <= 200 && mark.alt_text.length <= 200);
      assert.ok(mark.prev.length <= 150 && mark.next.length <= 150);
      assert.ok(mark.video.length <= 80);
      assert.equal('suspect' in mark, false);
    }
    assert.equal(input.marks[0].term, 'take off');
    assert.equal(input.context.conversationAllowed, false);
    assert.equal(input.context.channels[0], 'Chan');
  });

  test('loads the prompt file at each call', async () => {
    process.env.ST_REVIEW_PROMPT = promptFile;
    await fs.writeFile(promptFile, 'first prompt');
    assert.equal(review.buildInput([], {}).system, 'first prompt');
    await fs.writeFile(promptFile, 'second prompt');
    assert.equal(review.buildInput([], {}).system, 'second prompt');
  });

  test('the committed prompt keeps the no-pause rule and leaves recognition errors to the server', async () => {
    const text = await fs.readFile(path.join(__dirname, '../tutor/review.md'), 'utf8');
    assert.match(text, /Never mention pauses, missed days, streaks or rhythm/);
    assert.match(text, /Recognition errors are handled by the server/);
  });

  test('the check input uses the same clipping and no angle brackets', () => {
    const { user, system } = review.buildCheckInput([
      { id: 7, text: '<b>' + 'x'.repeat(300), prev: 'p'.repeat(300), next: 'n <i>' },
      { id: 8, text: '', prev: '', next: '' },
    ]);
    const input = JSON.parse(user);
    assert.deepEqual(Object.keys(input), ['lines']);
    assert.deepEqual(input.lines.map(({ id }) => id), [7]);
    assert.equal(input.lines[0].text.length, 200);
    assert.equal(input.lines[0].prev.length, 150);
    assert.equal(input.lines[0].next, 'n i');
    assert.match(system, /speech-recognition/);
  });

  test('the check answer: first object, known ids only, anything else is an empty list', () => {
    const ids = [1, 2, 3];
    assert.deepEqual(review.parseCheck('```json\n{"bad":[2]}\n```', ids), [2]);
    assert.deepEqual(review.parseCheck('{"bad":[3, "1"]} {"bad":[2]}', ids), [3, 1]);
    for (const raw of ['', 'none', '{"bad":[9]}', '{"bad":"2"}', '{"bad":[2', '[2]', null]) {
      assert.deepEqual(review.parseCheck(raw, ids), [], String(raw));
    }
  });
});

describe('answer enforcement', () => {
  const marks = [
    { id: 1, text: 'Honestly, that ship has sailed.' },
    { id: 2, text: 'could you have it done by friday' },
    { id: 4, text: 'I am not gonna sugarcoat it.' },
    { id: 5, text: 'Sure, and I am the Queen of England.' },
    { id: 6, text: 'It is a long story.' },
  ];
  const facts = ['за два месяца ты возвращался к Cooking show в 4 разных днях', 'за неделю 6,5 ч видео'];
  const item = (mark_id, kind = 'meaning', extra = {}) => ({ mark_id, kind, term: 'term ' + mark_id, meaning: 'смысл ' + mark_id, example: 'An example.', ...extra });

  test('keeps at most 3 meaning/chunks items; unclear and unknown kinds are dropped', () => {
    const raw = JSON.stringify({ items: [item(1, 'unclear'), item(2, 'chunks'), item(4), item(5, 'weird'), item(6), item(5)], pool: [], recommendations: twoRecs });
    const result = review.parseAndEnforce(raw, marks, facts);
    assert.deepEqual(result.items.map(({ mark_id, kind }) => [mark_id, kind]), [[2, 'chunks'], [4, 'meaning'], [6, 'meaning']]);
  });

  test('drops unknown, duplicate and empty items and pool entries', () => {
    const raw = '```json\n' + JSON.stringify({
      items: [item(99), item(1), item(1, 'chunks'), { mark_id: 2, kind: 'meaning', term: '', meaning: '' }, null, 'x'],
      pool: [{ mark_id: 99, term: 'ghost' }, { mark_id: 5, term: 'Queen of England' }, { mark_id: 5, term: 'queen of england' }, { mark_id: 4, term: '' }],
      recommendations: twoRecs,
    }) + '\n```';
    const result = review.parseAndEnforce(raw, marks, facts);
    assert.deepEqual(result.items.map(({ mark_id, kind }) => [mark_id, kind]), [[1, 'meaning']]);
    assert.deepEqual(result.pool, [{ mark_id: 5, term: 'Queen of England' }]);
  });

  test('takes the first JSON object and the recommendations of a following one', () => {
    const first = { items: [item(1)], pool: [] };
    const split = JSON.stringify(first) + '\n' + JSON.stringify({ recommendations: [{ type: 'repeat', text: 'x', reason: '' }, twoRecs[1]] }) + '\n{"items":[]}';
    const result = review.parseAndEnforce(split, marks, facts, { channels: ['Cooking show'] });
    assert.deepEqual(result.items.map(({ mark_id }) => mark_id), [1]);
    assert.deepEqual(result.recommendations.map(({ type }) => type), ['repeat', 'rest']);
    const own = JSON.stringify({ ...first, recommendations: [twoRecs[1], twoRecs[0]] }) + JSON.stringify({ items: [item(2)], recommendations: [] });
    const kept = review.parseAndEnforce('Here: ' + own, marks, facts, { channels: ['Cooking show'] });
    assert.deepEqual(kept.recommendations.map(({ type }) => type), ['rest', 'video']);
  });

  test('rejects invalid or truncated JSON', () => {
    for (const raw of ['', '   ', null, 'not json', '{"items":[{"mark_id":1,"kind":"meaning"', '[1,2]', '{"pool":[]}']) {
      assert.throws(() => review.parseAndEnforce(raw, marks, facts), { code: 'invalid_json' });
    }
  });

  test('the server writes the recommendation texts from the channel facts; rest has no reason', () => {
    const channels = ['Cooking show', 'Podcast'];
    const factsTwo = [
      'за два месяца ты возвращался к Cooking show в 4 разных днях',
      'за два месяца ты возвращался к Podcast в 3 разных днях',
      'за неделю 6,5 ч видео',
    ];
    const run = (recommendations, opts = {}) => review.parseAndEnforce(JSON.stringify({ items: [], recommendations }), marks, factsTwo,
      { channels, ...opts }).recommendations;
    assert.deepEqual(run([
      { type: 'video', text: 'ещё один выпуск Podcast — Episode 12: the big one', reason: 'ты 3 раза возвращался к Podcast' },
      { type: 'rest', text: 'отдохни', reason: factsTwo[2] },
    ]), [
      { type: 'video', text: 'ещё один выпуск Podcast', reason: factsTwo[1] },
      { type: 'rest', text: 'русский вечер', reason: '' },
    ]);
    assert.deepEqual(run([
      { type: 'repeat', text: 'пересмотреть', reason: factsTwo[2] },
      { type: 'conversation', text: 'поговорить', reason: factsTwo[0] },
    ]), [
      { type: 'repeat', text: 'пересмотреть сцену из Cooking show', reason: factsTwo[0] },
      { type: 'rest', text: 'русский вечер', reason: '' },
    ]);
    assert.deepEqual(run([]).map(({ type, text }) => [type, text]), [['video', 'ещё один выпуск Cooking show'], ['rest', 'русский вечер']]);
    const three = run([twoRecs[0], { type: 'video', text: 'ещё один выпуск Cooking show', reason: factsTwo[0] }, twoRecs[1]]);
    assert.deepEqual(three.map(({ type }) => type), ['video', 'rest']);
    assert.ok(run([{ type: 'video', text: 'после перерыва Cooking show!', reason: factsTwo[0] }]).every(({ text }) => !/перерыв|!/.test(text)));
    for (const rec of [...run([twoRecs[1], twoRecs[0]]), ...run([{ type: 'rest', text: 'x', reason: factsTwo[2] }])]) {
      if (rec.type === 'rest') assert.equal(rec.reason, '');
      else assert.match(rec.reason, /возвращался/);
    }
    const noFacts = review.parseAndEnforce(JSON.stringify({ items: [], recommendations: twoRecs }), marks, [], { channels: [] }).recommendations;
    assert.deepEqual(noFacts, [{ type: 'video', text: 'ещё одно видео на английском', reason: '' }, { type: 'rest', text: 'русский вечер', reason: '' }]);
  });
});

describe('server-made unclear items (runModel)', () => {
  const context = { facts: ['за два месяца ты возвращался к Cooking show в 4 разных днях'], channels: ['Cooking show'], conversationAllowed: false };

  test('suspect and check-flagged marks never reach the review; one unclear item comes after the explained ones', async () => {
    const marks = fixture.cases[0].input.marks; // mark 3 carries suspect: true, mark 8 has no text
    let sent;
    const result = await review.runModel(marks, context, { ask: stubAsk({ bad: [5], reply: (input) => {
      sent = input.marks.map(({ mark_id }) => mark_id);
      return { items: [
        { mark_id: 1, kind: 'meaning', term: 'that ship has sailed', meaning: 'Поздно.', example: 'That ship has sailed.' },
        { mark_id: 2, kind: 'chunks', term: 'could you | have it', meaning: 'Можешь сделать.', example: 'Could you have it ready?' },
        { mark_id: 4, kind: 'meaning', term: 'sugarcoat', meaning: 'Приукрашивать.', example: 'Do not sugarcoat it.' },
        { mark_id: 6, kind: 'unclear', term: 'x', meaning: 'y' },
      ], pool: [{ mark_id: 7, term: 'long story' }, { mark_id: 5, term: 'Queen of England' }], recommendations: [] };
    } }) });
    assert.deepEqual(sent, [1, 2, 4, 6, 7]);
    assert.deepEqual(result.flagged, [3, 5]);
    assert.deepEqual(result.items.map(({ mark_id, kind }) => [mark_id, kind]), [[1, 'meaning'], [2, 'chunks'], [3, 'unclear']]);
    assert.deepEqual(result.items[2], { mark_id: 3, kind: 'unclear', term: '', meaning: UNCLEAR });
    assert.deepEqual(result.pool, [{ mark_id: 7, term: 'long story' }]);
  });

  test('no flagged marks: up to 3 explained items; all flagged: no review call at all', async () => {
    const marks = fixture.cases[1].input.marks;
    const three = await review.runModel(marks, context, { ask: stubAsk({ bad: [], reply: {
      items: [11, 12, 13].map((id) => ({ mark_id: id, kind: 'meaning', term: 't' + id, meaning: 'm', example: 'e' })), pool: [], recommendations: [],
    } }) });
    assert.deepEqual(three.items.map(({ mark_id }) => mark_id), [11, 12, 13]);
    let calls = 0;
    const none = await review.runModel(marks, context, { ask: async (_s, _u, _sig, options) => {
      calls++;
      return options?.task === 'review-check' ? '{"bad":[11,12,13,14]}' : 'unused';
    } });
    assert.equal(calls, 1);
    assert.deepEqual(none.sent, []);
    assert.deepEqual(none.items.map(({ mark_id, kind }) => [mark_id, kind]), [[11, 'unclear']]);
    assert.equal(none.recommendations.length, 2);
  });
});

describe('facts', () => {
  test('channel returns over two months with the right plural; no pool-size or missed-days facts', () => {
    assert.equal(review.returnsFact('Alpha', 1), 'за два месяца ты возвращался к Alpha в 1 разный день');
    assert.equal(review.returnsFact('Alpha', 2), 'за два месяца ты возвращался к Alpha в 2 разных дня');
    assert.equal(review.returnsFact('Alpha', 5), 'за два месяца ты возвращался к Alpha в 5 разных днях');
    assert.equal(review.returnsFact('Alpha', 11), 'за два месяца ты возвращался к Alpha в 11 разных днях');
    assert.equal(review.returnsFact('Alpha', 21), 'за два месяца ты возвращался к Alpha в 21 разный день');
    assert.equal(review.returnsFact('Alpha', 23), 'за два месяца ты возвращался к Alpha в 23 разных дня');
    const { facts, channels } = review.buildFacts({
      channels: [{ name: 'Alpha', days: 21 }, { name: 'Beta', days: 3 }, { name: 'Delta', days: 1 }],
      weekVideoHours: 6.46, weekReadingHours: 0, poolActive: 22,
    });
    assert.deepEqual(facts, [
      'за два месяца ты возвращался к Alpha в 21 разный день',
      'за два месяца ты возвращался к Beta в 3 разных дня',
      'за неделю 6,5 ч видео',
    ]);
    assert.deepEqual(channels, ['Alpha', 'Beta', 'Delta']);
    assert.deepEqual(review.buildFacts({ channels: [], weekVideoHours: 3, weekReadingHours: 0.4 }).facts, ['за неделю 3 ч видео и 0,4 ч чтения']);
    for (const fact of facts) {
      for (const word of fixture.common.forbiddenWords.concat(['без ', 'пул'])) assert.ok(!fact.includes(word), `${fact} / ${word}`);
    }
  });
});

// ---------------------------------------------------------------- routes

describe('POST /review/run', () => {
  test('nothing new → empty, no model call', async (t) => {
    const model = mockModel(t, async () => answer({}));
    insertMark({ reviewed_at: minutesAgo(1) });
    assert.deepEqual(await request('/review/run', {}), { empty: true });
    assert.equal(model.mock.callCount(), 0);
  });

  test('a full review: items, the unclear item last, compact lines, blind lines, pool and /review/last', async (t) => {
    db.prepare("INSERT INTO watch_log (day, kind, site, channel_id, channel, video_id, title, lang, seconds) VALUES (?, 'video', 'youtube', 'c', 'Channel A', 'v', 't', 'en', 600)")
      .run(review.dayString(Date.now()));
    db.prepare("INSERT INTO watch_log (day, kind, site, channel_id, channel, video_id, title, lang, seconds) VALUES (?, 'video', 'youtube', 'c', 'Channel A', 'v', 't', 'en', 600)")
      .run(review.dayString(Date.now() - 86_400_000));
    const older = insertMark({ video_id: 'yt:bbbbbbbbbbb', title: 'Video B', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', text: 'That ship has sailed long ago.', t: 50, reviewed_at: minutesAgo(100) });
    pool.add({ term: 'That ship has sailed', context: 'That ship has sailed long ago.', videoId: 'yt:bbbbbbbbbbb', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', t: 50, markId: older });
    db.prepare("UPDATE pool SET retired_at = ? WHERE term_norm = 'that ship has sailed'").run(minutesAgo(60));
    pool.add({ term: 'sugarcoat', context: 'old', videoId: 'yt:ccccccccccc', markId: null });
    db.prepare("UPDATE pool SET seen = 5 WHERE term_norm = 'sugarcoat'").run();

    const backlog = insertMark({ text: 'An old line from last week.', created_at: minutesAgo(3 * 24 * 60) });
    const word = insertMark({ kind: 'word', term: 'sugarcoat', text: 'I am not gonna sugarcoat it.' });
    const skipped = insertMark({ text: 'It is a long story.' });
    const page = insertMark({ kind: 'page', t: null, video_id: '', channel: '', title: 'Article', url: 'https://example.com/a', text: 'Break a leg tonight.', source: 'dom' });
    const russian = insertMark({ lang: 'ru', text: 'Русская строка' });
    const blind = insertMark({ text: '', prev: '', next: '', source: 'none', t: 12 });
    const young = insertMark({ text: '', source: 'none', created_at: new Date(Date.now() - 5000).toISOString() });
    const suspect = insertMark({ source: 'asr', text: 'the cat moved my calendar to the ocean', alt_text: 'they moved my flight to Tuesday', alt_lang: 'en', next: 'So I lost a day.', t: 40 });
    const flagged = insertMark({ text: 'potato salad the dragon on the senate', t: 44 });
    const sailed = insertMark({ text: 'Honestly, that ship has sailed.', next: 'Yeah, the deadline was last week.', t: 2 });

    let seen;
    const model = mockModel(t, async (messages, options) => {
      seen = { input: userInput(messages), options, system: messages[0].content };
      return answer({
        items: [
          { mark_id: sailed, kind: 'meaning', term: 'that ship has sailed', meaning: 'Поздно: шанс упущен.', example: 'The offer is gone, that ship has sailed.' },
          { mark_id: page, kind: 'meaning', term: 'break a leg', meaning: 'Пожелание удачи.', example: 'Break a leg at the show.' },
          { mark_id: skipped, kind: 'unclear', term: 'story', meaning: '?' },
        ],
        pool: [{ mark_id: word, term: 'sugarcoat' }, { mark_id: suspect, term: 'the ocean' }],
        recommendations: [
          { type: 'video', text: 'ещё один выпуск Channel A — Big Episode', reason: 'ты возвращался к Channel A' },
          { type: 'conversation', text: 'поговорить', reason: 'нет' },
        ],
      });
    }, async (messages) => answer({ bad: [userInput(messages).lines.find(({ text }) => text.startsWith('potato')).id] }));
    const result = await request('/review/run', {});
    assert.equal(model.mock.callCount(), 1);
    assert.deepEqual({ role: seen.options.role, temperature: seen.options.temperature, maxTokens: seen.options.maxTokens, timeoutMs: seen.options.timeoutMs },
      { role: 'tutor', temperature: 0, maxTokens: 900, timeoutMs: 60000 });
    assert.match(seen.system, /разбор/);
    assert.deepEqual(seen.input.context.facts, ['за два месяца ты возвращался к Channel A в 2 разных дня', 'за неделю 0,3 ч видео']);
    assert.equal(seen.input.context.conversationAllowed, false);
    assert.deepEqual(sorted(seen.input.marks.map(({ mark_id }) => mark_id)), [word, skipped, page, sailed]);
    assert.deepEqual(sorted(model.checks[0].input.lines.map(({ id }) => id)), [word, skipped, page, flagged, sailed]);
    assert.equal(seen.input.marks.find(({ mark_id }) => mark_id === word).term, 'sugarcoat');

    assert.deepEqual(result.items.map(({ mark_id, kind }) => [mark_id, kind]), [[sailed, 'meaning'], [page, 'meaning'], [flagged, 'unclear']]);
    const first = result.items[0];
    assert.equal(first.line, 'Honestly, that ship has sailed.');
    assert.equal(first.next, 'Yeah, the deadline was last week.');
    assert.equal(first.t, 2);
    assert.equal(first.title, 'Video A');
    assert.deepEqual(first.previous, { context: 'That ship has sailed long ago.', title: 'Video B', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', t: 50 });
    assert.equal(result.items[1].t, null);
    assert.deepEqual(result.items[2], { mark_id: flagged, kind: 'unclear', term: '', meaning: UNCLEAR, line: 'potato salad the dragon on the senate', next: 'After.',
      url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', t: 44, title: 'Video A' });
    // Nothing of this run is lost: every other mark with text is a compact line (newest first).
    assert.deepEqual(result.compact.map(({ mark_id, line, term }) => [mark_id, line, term]), [
      [suspect, 'the cat moved my calendar to the ocean', ''],
      [skipped, 'It is a long story.', ''],
      [word, 'I am not gonna sugarcoat it.', 'sugarcoat'],
    ]);
    assert.deepEqual(result.compact[0], { mark_id: suspect, line: 'the cat moved my calendar to the ocean', term: '', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', t: 40, title: 'Video A' });
    assert.deepEqual(result.blind, [{ mark_id: blind, url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', t: 12, title: 'Video A' }]);
    assert.deepEqual(result.recommendations, [
      { type: 'video', text: 'ещё один выпуск Channel A', reason: 'за два месяца ты возвращался к Channel A в 2 разных дня' },
      { type: 'rest', text: 'русский вечер', reason: '' },
    ]);

    assert.deepEqual(reviewedIds(), sorted([older, backlog, word, skipped, page, russian, blind, suspect, flagged, sailed]));
    assert.ok(!reviewedIds().includes(young));
    assert.deepEqual(poolTerms(), [
      { term_norm: 'break a leg', origin: 'review', mark_id: page },
      { term_norm: 'sugarcoat', origin: 'mark', mark_id: null },
      { term_norm: 'that ship has sailed', origin: 'review', mark_id: sailed },
    ]);
    assert.equal(db.prepare("SELECT seen FROM pool WHERE term_norm = 'sugarcoat'").get().seen, 5);
    assert.deepEqual({ ...db.prepare("SELECT mark_id, video_id, t, context FROM pool_examples WHERE term_norm = 'sugarcoat'").get() },
      { mark_id: word, video_id: 'yt:aaaaaaaaaaa', t: 30, context: 'I am not gonna sugarcoat it.' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pool_examples WHERE mark_id IN (?, ?, ?)').get(backlog, suspect, flagged).n, 0);
    const stored = db.prepare('SELECT * FROM reviews WHERE id = ?').get(result.id);
    assert.ok(JSON.parse(stored.mark_ids).includes(backlog));
    assert.ok(!JSON.stringify(result).includes('An old line'));

    assert.deepEqual(await request('/review/last'), result);
    // Only the 5-second-old YouTube mark is left, still waiting for its late text.
    assert.deepEqual(await request('/review/run', {}), { waiting: true });
  });

  test('a backlog older than 24 h is stamped silently: no model call, no pool, empty answer', async (t) => {
    const model = mockModel(t, async () => answer({}));
    const ids = [1, 2, 3].map((i) => insertMark({ kind: 'word', term: 'idiom ' + i, text: 'Old line ' + i, created_at: minutesAgo((24 + i) * 60) }));
    ids.push(insertMark({ text: '', source: 'none', created_at: minutesAgo(30 * 60) }));
    assert.deepEqual(await request('/review/run', {}), { empty: true });
    assert.equal(model.mock.callCount(), 0);
    assert.equal(model.checks.length, 0);
    assert.deepEqual(reviewedIds(), ids);
    assert.deepEqual(poolTerms(), []);
    assert.deepEqual(await request('/review/last'), { none: true });
  });

  test('only YouTube marks waiting for late text → waiting, nothing stamped', async (t) => {
    const model = mockModel(t, async () => answer({}));
    const recent = new Date(Date.now() - 5000).toISOString();
    insertMark({ text: '', source: 'none', created_at: recent });
    insertMark({ source: 'asr', text: 'recognized line', created_at: recent });
    assert.deepEqual(await request('/review/run', {}), { waiting: true });
    assert.equal(model.mock.callCount(), 0);
    assert.deepEqual(reviewedIds(), []);
  });

  test('only blind marks: no model call, every blind mark of the run as a line, two default recommendations', async (t) => {
    const model = mockModel(t, async () => answer({}));
    const ids = Array.from({ length: 12 }, (_, i) => insertMark({ text: '', source: 'none', t: i * 10 }));
    const noTime = insertMark({ kind: 'word', term: 'gist', text: '', source: 'none', t: null, video_id: '', url: 'https://example.com/a', title: 'Article' });
    const result = await request('/review/run', {});
    assert.equal(model.mock.callCount(), 0);
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.compact, []);
    assert.equal(result.blind.length, 10);
    assert.deepEqual(result.blind[0], { mark_id: noTime, url: 'https://example.com/a', t: null, title: 'Article' });
    assert.deepEqual(result.blind.slice(1).map(({ mark_id }) => mark_id), ids.slice(3).reverse());
    assert.deepEqual(result.recommendations.map(({ type }) => type), ['video', 'rest']);
    assert.deepEqual(reviewedIds(), sorted([...ids, noTime]));
  });

  test('invalid JSON → one retry with half of the marks → error; nothing stamped; logs hold no mark text', async (t) => {
    const texts = Array.from({ length: 6 }, (_, i) => `Secret synthetic line number ${i} zebra`);
    texts.forEach((text) => insertMark({ text }));
    const sent = [];
    mockModel(t, async (messages) => {
      sent.push(userInput(messages).marks.length);
      return answer('{"items":[{"mark_id":1,"kind":"meaning","term":"Secret synthetic output zebra"');
    });
    const result = await request('/review/run', {}, 502);
    assert.deepEqual(result, { error: 'review_failed' });
    assert.deepEqual(sent, [6, 3]);
    assert.deepEqual(reviewedIds(), []);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviews').get().n, 0);
    const logs = (await Promise.all((await fs.readdir(process.env.ST_LOG_DIR)).map((file) =>
      fs.readFile(path.join(process.env.ST_LOG_DIR, file), 'utf8')))).join('\n');
    assert.match(logs, /review/);
    assert.doesNotMatch(logs, /zebra/);
  });

  test('an empty answer is retried with half of the marks under its own router task names', async (t) => {
    const diag = require('../diag');
    const tasks = t.mock.method(diag, 'noteRequest', () => {});
    const ids = [1, 2, 3, 4].map((i) => insertMark({ text: 'Line ' + i }));
    const sizes = [];
    mockModel(t, async (messages, options) => {
      assert.equal(options.allowEmpty, true);
      sizes.push(userInput(messages).marks.length);
      return sizes.length === 1 ? answer('') : answer({ items: [], pool: [], recommendations: twoRecs });
    });
    const result = await request('/review/run', {});
    assert.deepEqual(sizes, [4, 2]);
    assert.deepEqual(tasks.mock.calls.map(({ arguments: [task] }) => task), ['review-check', 'review-marks', 'review-marks']);
    // The marks left out of the retry are still shown, as compact lines.
    assert.deepEqual(result.compact.map(({ mark_id }) => mark_id), ids.slice().reverse());
    assert.deepEqual(reviewedIds(), ids);
  });

  test('a blind mark that gets its late text during the model call is not stamped', async (t) => {
    insertMark({ text: 'A normal line.' });
    const blind = insertMark({ text: '', prev: '', next: '', source: 'none', t: 7 });
    mockModel(t, async () => {
      db.prepare("UPDATE marks SET text = 'Late caption arrived.', source = 'youtube-late' WHERE id = ?").run(blind);
      return answer({ items: [], pool: [], recommendations: twoRecs });
    });
    const result = await request('/review/run', {});
    assert.deepEqual(result.blind, []);
    assert.ok(!reviewedIds().includes(blind));
    assert.ok(!JSON.parse(db.prepare('SELECT mark_ids FROM reviews WHERE id = ?').get(result.id).mark_ids).includes(blind));
    assert.deepEqual(await request('/review/last'), result);
  });

  test('«Раньше» never comes from the same video', async (t) => {
    const older = insertMark({ text: 'Hold your horses, we are early.', t: 10, reviewed_at: minutesAgo(100) });
    pool.add({ term: 'hold your horses', context: 'Hold your horses, we are early.', videoId: 'yt:aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', t: 10, markId: older });
    const mark = insertMark({ text: 'Hold your horses, I said.', t: 90 });
    mockModel(t, async () => answer({
      items: [{ mark_id: mark, kind: 'meaning', term: 'hold your horses', meaning: 'Не спеши.', example: 'Hold your horses, please.' }],
      pool: [], recommendations: twoRecs,
    }));
    const result = await request('/review/run', {});
    assert.equal(result.items[0].previous, undefined);
  });

  test('the recognition check uses its own prompt and settings; flagged marks never reach the pool', async (t) => {
    const ids = [1, 2, 3].map((i) => insertMark({ text: 'Plain line number ' + i, t: i * 10 }));
    const [a, b, c] = ids;
    const model = mockModel(t, async (messages) => {
      assert.deepEqual(userInput(messages).marks.map(({ mark_id }) => mark_id), [a]);
      return answer({ items: [], pool: [{ mark_id: a, term: 'plain line' }, { mark_id: b, term: 'number two' }], recommendations: twoRecs });
    }, async () => answer({ bad: [c, b] }));
    const result = await request('/review/run', {});
    assert.deepEqual(result.items.map(({ mark_id, kind }) => [mark_id, kind]), [[c, 'unclear']]);
    assert.deepEqual(result.compact.map(({ mark_id, term }) => [mark_id, term]), [[b, ''], [a, 'plain line']]);
    assert.deepEqual(poolTerms().map(({ mark_id }) => mark_id), [a]);
    const [check] = model.checks;
    assert.equal(check.system, await fs.readFile(path.join(__dirname, '../tutor/review-check.md'), 'utf8'));
    assert.deepEqual({ role: check.options.role, temperature: check.options.temperature, maxTokens: check.options.maxTokens, timeoutMs: check.options.timeoutMs },
      { role: 'tutor', temperature: 0, maxTokens: 60, timeoutMs: 15000 });
  });

  test('a failed or nonsense check never stops the review', async (t) => {
    for (const check of [
      async () => { throw Object.assign(new Error('timeout'), { code: 'lmstudio_timeout' }); },
      async () => answer('I think line 2 is odd'),
      async () => answer({ bad: [99999] }),
    ]) {
      const id = insertMark({ text: 'An ordinary line.' });
      let sent;
      mockModel(t, async (messages) => {
        sent = userInput(messages).marks;
        return answer({ items: [], pool: [], recommendations: twoRecs });
      }, check);
      assert.equal(typeof (await request('/review/run', {})).id, 'number');
      assert.deepEqual(sent.map(({ mark_id }) => mark_id), [id]);
      lm.chat.mock.restore();
    }
  });

  test('a model failure or an abort stamps nothing', async (t) => {
    insertMark();
    mockModel(t, async () => { throw Object.assign(new Error('LM Studio down'), { code: 'local_unavailable' }); });
    const down = await request('/review/run', {}, 503);
    assert.equal(down.error, 'local_unavailable');
    assert.deepEqual(reviewedIds(), []);

    const controller = new AbortController();
    lm.chat.mock.mockImplementation(async () => {
      controller.abort();
      return answer({ items: [], pool: [], recommendations: twoRecs });
    });
    await assert.rejects(review.runReview({ signal: controller.signal }));
    assert.deepEqual(reviewedIds(), []);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviews').get().n, 0);
  });

  test('concurrent runs make one model call; the second gets review_running', async (t) => {
    insertMark();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const model = mockModel(t, async () => {
      await gate;
      return answer({ items: [], pool: [], recommendations: twoRecs });
    });
    const first = request('/review/run', {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(await request('/review/run', {}, 409), { error: 'review_running' });
    release();
    assert.equal(typeof (await first).id, 'number');
    assert.equal(model.mock.callCount(), 1);
  });

  test('the prompt file is read at each review', async (t) => {
    process.env.ST_REVIEW_PROMPT = promptFile;
    const systems = [];
    mockModel(t, async (messages) => {
      systems.push(messages[0].content);
      return answer({ items: [], pool: [], recommendations: twoRecs });
    });
    await fs.writeFile(promptFile, 'prompt version one');
    insertMark();
    await request('/review/run', {});
    await fs.writeFile(promptFile, 'prompt version two');
    insertMark();
    await request('/review/run', {});
    assert.deepEqual(systems, ['prompt version one', 'prompt version two']);
  });

  test('/review/last before any review', async () => {
    assert.deepEqual(await request('/review/last'), { none: true });
  });
});
