'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { after, before, test } = require('node:test');

const vocabBytes = Buffer.from('\uFEFF' + JSON.stringify([
  { word: 'take off', context: 'The plane will take off.', videoId: 'yt:old',
    addedAt: '2025-01-01T00:00:00.000Z', lastAt: '2025-05-01T00:00:00.000Z' },
  { word: 'Take Off!', context: 'It will take off soon.', videoId: 'yt:newer',
    addedAt: '2025-03-01T00:00:00.000Z', lastAt: '2025-06-01T00:00:00.000Z' },
  { word: 'Взлететь', context: 'Самолёт готов взлететь.', lastAt: '2025-02-01T00:00:00.000Z' },
], null, 2) + '\r\n');

let tmp, vocabFile, db, pool, server, baseUrl;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-pool-'));
  process.env.ST_DATA_DIR = tmp;
  process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
  process.env.ST_LOG_DIR = path.join(tmp, 'logs');
  vocabFile = path.join(tmp, 'vocab.json');
  await fs.writeFile(vocabFile, vocabBytes);
  const { app } = require('../server');
  ({ db } = require('../learning/db'));
  pool = require('../learning/pool');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db?.close();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
});

async function request(route, body) {
  const options = { signal: AbortSignal.timeout(5000) };
  if (body !== undefined) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await fetch(baseUrl + route, options);
  const json = await response.json();
  assert.equal(response.status, 200, JSON.stringify(json));
  return json;
}

test('startup migrates legacy vocab once and keeps the file byte-identical', async () => {
  const rows = await request('/pool');
  assert.deepEqual(rows.map(({ term, term_norm, context, video_id, origin, last_mark_at }) =>
    ({ term, term_norm, context, video_id, origin, last_mark_at })), [
    { term: 'Take Off!', term_norm: 'take off', context: 'It will take off soon.', video_id: 'yt:newer',
      origin: 'vocab', last_mark_at: '2025-06-01T00:00:00.000Z' },
    { term: 'Взлететь', term_norm: 'взлететь', context: 'Самолёт готов взлететь.', video_id: null,
      origin: 'vocab', last_mark_at: '2025-02-01T00:00:00.000Z' },
  ]);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'vocab_migrated'").get().value, '1');
  assert.deepEqual(await fs.readFile(vocabFile), vocabBytes);

  const reopened = new DatabaseSync(process.env.ST_LEARNING_DB);
  try {
    pool.init(reopened);
  } finally {
    reopened.close();
  }
  assert.deepEqual(await request('/pool'), rows);
  assert.deepEqual(await fs.readFile(vocabFile), vocabBytes);
  assert.deepEqual(pool.counts(), { active: 2, total: 2, retired: 0 });
  assert.equal(pool.retireAfter, 8);
});

test('missing, corrupt and wrong-shaped vocab files warn and record a zero-item migration', async (t) => {
  const warnings = t.mock.method(console, 'log', () => {});
  const dataPath = path.join(tmp, 'unreadable-vocab');
  const file = path.join(dataPath, 'vocab.json');
  await fs.mkdir(dataPath);
  process.env.ST_DATA_DIR = dataPath;
  try {
    for (const [index, bytes] of [null, Buffer.from('[broken'), Buffer.from('{"word":"no array"}')].entries()) {
      if (bytes) await fs.writeFile(file, bytes);
      const isolated = new DatabaseSync(path.join(dataPath, `case-${index}.db`));
      try {
        pool.init(isolated);
        assert.equal(isolated.prepare('SELECT COUNT(*) AS n FROM pool').get().n, 0);
        assert.equal(isolated.prepare("SELECT value FROM meta WHERE key = 'vocab_migrated'").get().value, '1');
        if (bytes) assert.deepEqual(await fs.readFile(file), bytes);
        else await assert.rejects(fs.stat(file), { code: 'ENOENT' });
        pool.init(isolated);
      } finally {
        isolated.close();
      }
    }
  } finally {
    process.env.ST_DATA_DIR = tmp;
  }
  assert.equal(warnings.mock.callCount(), 3);
  for (const call of warnings.mock.calls) assert.match(call.arguments[0], /WARN\s+\[pool\].*importing 0 items/u);
});

test('a migration SQL error is logged and leaves the import eligible for retry', async (t) => {
  const warnings = t.mock.method(console, 'log', () => {});
  const isolated = new DatabaseSync(path.join(tmp, 'failed-migration.db'));
  try {
    isolated.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO meta VALUES ('test_block', '1');
      CREATE TRIGGER reject_meta BEFORE INSERT ON meta
      WHEN NEW.key = 'vocab_migrated' AND EXISTS (SELECT 1 FROM meta WHERE key = 'test_block')
      BEGIN SELECT RAISE(ABORT, 'test migration error'); END;
    `);
    pool.init(isolated);
    assert.ok(warnings.mock.calls.some((c) => /WARN\s+\[pool\].*Could not initialize pool/u.test(c.arguments[0])));
    assert.equal(isolated.prepare('SELECT COUNT(*) AS n FROM pool').get().n, 0);
    const migrated = isolated.prepare("SELECT value FROM meta WHERE key = 'vocab_migrated'");
    assert.equal(migrated.get(), undefined);
    isolated.exec("DELETE FROM meta WHERE key = 'test_block'");
    pool.init(isolated);
    assert.equal(migrated.get().value, '1');
    assert.equal(isolated.prepare('SELECT COUNT(*) AS n FROM pool').get().n, 2);
    assert.deepEqual(await fs.readFile(vocabFile), vocabBytes);
  } finally {
    isolated.close();
  }
});

test('marks normalize EN and RU terms and re-marking resets seen and retirement', async () => {
  const first = {
    kind: 'word', term: '  I  didn’t See\tThat  Coming?! ', text: 'I didn’t see that coming.',
    source: 'youtube', videoId: 'yt:first', title: 'First video', url: 'https://example.test/first', t: 1.5,
    clientId: 'first-word',
  };
  const second = {
    ...first, term: "I didn't see that coming", text: 'Well, I didn’t see that coming.',
    videoId: 'yt:second', title: 'Second video', url: 'https://example.test/second', t: 2.5,
    clientId: 'second-word',
  };
  const norm = "i didn't see that coming";
  const { id: firstId } = await request('/marks', first);
  const lookup = db.prepare('SELECT * FROM pool WHERE term_norm = ?');
  const original = lookup.get(norm);
  assert.equal(original.mark_id, firstId);
  assert.equal(original.context, first.text);
  assert.equal(original.origin, 'dict');
  assert.equal(original.source, 'youtube');
  const retiredAt = '2025-07-01T00:00:00.000Z';
  db.prepare('UPDATE pool SET seen = 8, retired_at = ?, last_mark_at = ? WHERE id = ?')
    .run(retiredAt, retiredAt, original.id);

  assert.equal((await request('/marks', { ...first, term: 'changed on retry' })).id, firstId);
  assert.equal(lookup.get(norm).retired_at, retiredAt);
  assert.equal(lookup.get('changed on retry'), undefined);
  const { id: secondId } = await request('/marks', second);
  const refreshed = lookup.get(norm);
  assert.deepEqual({ ...refreshed }, {
    ...original, term: second.term, context: second.text, video_id: second.videoId, url: second.url,
    t: second.t, mark_id: secondId, last_mark_at: refreshed.last_mark_at, seen: 0, retired_at: null,
  });
  assert.ok(refreshed.last_mark_at > retiredAt);

  const examples = db.prepare('SELECT mark_id FROM pool_examples WHERE term_norm = ? ORDER BY mark_id').all(norm);
  assert.deepEqual(examples.map(({ mark_id }) => mark_id), [firstId, secondId]);
  assert.deepEqual(pool.previousExample(norm, second.videoId), {
    context: first.text, title: first.title, url: first.url, t: first.t,
  });
  assert.deepEqual(pool.previousExample(norm, 'yt:third'), {
    context: second.text, title: second.title, url: second.url, t: second.t,
  });
  assert.equal(pool.previousExample('missing', first.videoId), null);

  const { id: russianId } = await request('/marks', {
    kind: 'page', term: '  ЭТО  “НЕ\nИГРА” сейчас  !  ', text: 'Это «не игра» сейчас.', source: 'dom',
  });
  const russianNorm = 'это "не игра" сейчас';
  assert.equal(lookup.get(russianNorm).mark_id, russianId);
  assert.equal(lookup.get(russianNorm).origin, 'mark');
  assert.equal(pool.previousExample(russianNorm, first.videoId), null);
});

test('review can add a term and previousExample excludes the only video', () => {
  pool.add({
    term: '  Long  shot. ', context: 'It is a long shot.', source: 'asr', origin: 'review',
    videoId: 'yt:review', url: 'https://example.test/review', t: 0, markId: 1000,
  });
  assert.equal(pool.previousExample('long shot', 'yt:review'), null);
  assert.deepEqual(pool.previousExample('long shot', 'yt:another'), {
    context: 'It is a long shot.', url: 'https://example.test/review', t: 0,
  });
  assert.equal(db.prepare('SELECT origin FROM pool WHERE term_norm = ?').get('long shot').origin, 'review');
});

test('a failed pool write never loses the mark and rolls back only the pool part', () => {
  const { saveMark } = require('../learning/marks');
  db.exec(`
    INSERT INTO meta VALUES ('test_block_example', '1');
    CREATE TRIGGER reject_example BEFORE INSERT ON pool_examples
    WHEN NEW.term_norm = 'on track' AND EXISTS (SELECT 1 FROM meta WHERE key = 'test_block_example')
    BEGIN SELECT RAISE(ABORT, 'test example error'); END;
  `);
  const mark = { kind: 'word', term: 'on track', clientId: 'failed-pool' };
  const lookup = db.prepare('SELECT mark_id FROM pool WHERE term_norm = ?');
  const id = saveMark(mark);
  assert.equal(db.prepare('SELECT id FROM marks WHERE client_id = ?').get(mark.clientId).id, id);
  assert.equal(lookup.get(mark.term), undefined);
  db.exec("DELETE FROM meta WHERE key = 'test_block_example'; DROP TRIGGER reject_example");
});

test('a broken pool table does not break POST /marks', async () => {
  db.exec('ALTER TABLE pool RENAME TO pool_broken');
  try {
    const { id } = await request('/marks', { kind: 'word', term: 'broken pool', clientId: 'broken-pool' });
    assert.equal(db.prepare('SELECT term FROM marks WHERE id = ?').get(id).term, 'broken pool');
  } finally {
    db.exec('ALTER TABLE pool_broken RENAME TO pool');
  }
});

test('only ENOENT and SyntaxError record a zero-item migration; other read errors retry', (t) => {
  t.mock.method(console, 'log', () => {});
  for (const [code, migrated] of [['ENOENT', '1'], ['EBUSY', undefined], ['EACCES', undefined], ['EPERM', undefined]]) {
    const isolated = new DatabaseSync(':memory:');
    try {
      const readFile = () => { throw Object.assign(new Error(code), { code }); };
      pool.init(isolated, { readFile });
      assert.equal(isolated.prepare("SELECT value FROM meta WHERE key = 'vocab_migrated'").get()?.value, migrated, code);
    } finally {
      isolated.close();
    }
  }
});

test('bad vocab entries are skipped, the rest imported, and one info line is logged', (t) => {
  const lines = t.mock.method(console, 'log', () => {});
  const isolated = new DatabaseSync(':memory:');
  try {
    const items = [{ word: 'good one' }, { word: 'Good One!' }, { word: null }, { word: '' }, { word: 5 }, null, { term: 'x' }];
    pool.init(isolated, { readFile: () => JSON.stringify(items) });
    assert.deepEqual(isolated.prepare('SELECT term FROM pool').all().map((r) => r.term), ['good one']);
    assert.equal(isolated.prepare("SELECT value FROM meta WHERE key = 'vocab_migrated'").get().value, '1');
    const info = lines.mock.calls.map((c) => c.arguments[0]).filter((l) => /импортировано/u.test(l));
    assert.equal(info.length, 1);
    assert.match(info[0], /pool: импортировано 1 из 7 слов из vocab\.json \(пропущено 5, повторов 1\)/u);
  } finally {
    isolated.close();
  }
});

test('term normalization: NFC, wrapping pairs, trailing punctuation, ё->е key only', () => {
  const { termNorm } = pool;
  assert.equal(termNorm('Café'), 'café');
  for (const w of ['«take off»', '"take off"', '“take off”', "'take off'", '(take off)', '[take off]']) {
    assert.equal(termNorm(w), 'take off', w);
  }
  assert.equal(termNorm('take off...'), 'take off');
  assert.equal(termNorm("goin'"), "goin'");
  assert.equal(termNorm("it's"), "it's");
  assert.equal(termNorm('foo (bar)'), 'foo (bar)');
  assert.equal(termNorm('«Hi»!'), 'hi');
  assert.equal(termNorm('"a" and "b"'), '"a" and "b"');
  assert.equal(termNorm("goin'."), "goin'");
  assert.equal(termNorm('Ёлка'), 'елка');
  pool.add({ term: 'Ёж', context: null });
  const row = db.prepare("SELECT term, term_norm FROM pool WHERE term_norm = 'еж'").get();
  assert.deepEqual({ ...row }, { term: 'Ёж', term_norm: 'еж' });
});

test('migrated vocab words stay in the «Пул» list but are highlighted only after a new lookup', async () => {
  const stored = (norm) => db.prepare('SELECT origin FROM pool WHERE term_norm = ?').get(norm);
  assert.equal(stored('take off').origin, 'vocab');
  assert.equal(stored('взлететь').origin, 'vocab');
  const active = await request('/pool?active=1');
  assert.ok(active.length > 0);
  assert.ok(!active.some(({ term }) => term === 'Take Off!' || term === 'Взлететь'));
  assert.ok((await request('/pool')).some(({ term_norm }) => term_norm === 'take off'));
  assert.equal((await post('/pool/seen', { terms: ['take off'], line: 'We take off now.' })).json.counted, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pool_seen WHERE term_norm = 'take off'").get().n, 0);

  // A dictionary click is a word mark: the word comes back as 'dict' and is highlighted again.
  await request('/marks', { kind: 'word', term: 'Взлететь', text: 'Пора взлететь.', clientId: 'vocab-again' });
  assert.equal(stored('взлететь').origin, 'dict');
  assert.ok((await request('/pool?active=1')).some(({ term }) => term === 'Взлететь'));
  assert.equal((await post('/pool/seen', { terms: ['взлететь'], line: 'Пора взлететь.' })).json.counted, 1);
});

test('GET /pool filters active rows and caps the full newest-first list at 500', async () => {
  const retired = db.prepare("UPDATE pool SET retired_at = '2025-07-01' WHERE term_norm = 'take off' RETURNING id").get();
  const before = pool.counts();
  assert.equal(before.active, before.total - 1);
  const active = await request('/pool?active=1');
  assert.equal(active.length, before.active);
  assert.ok(active.every((row) => Object.keys(row).sort().join(',') === 'id,term'));
  assert.ok(!active.some(({ id }) => id === retired.id));
  assert.ok((await request('/pool')).some(({ id }) => id === retired.id));

  db.exec(`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)
    INSERT INTO pool (term, term_norm, last_mark_at)
    SELECT 'item ' || i, 'item ' || i, '2099-01-01T00:00:00.000Z' FROM n
  `);
  const full = await request('/pool');
  assert.equal(full.length, 500);
  assert.equal(full[0].term_norm, 'item 501');
  assert.equal(full.at(-1).term_norm, 'item 2');
  assert.equal((await request('/pool?active=1')).length, before.active + 501);

  db.exec(`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2100)
    INSERT INTO pool (term, term_norm, last_mark_at)
    SELECT 'cap ' || i, 'cap ' || i, '2099-02-01T00:00:00.000Z' FROM n
  `);
  const capped = await request('/pool?active=1');
  assert.equal(capped.length, 2000);
  assert.equal(capped[0].term, 'cap 2100');

  // The «Пул» list asks for the 100 newest only.
  const newest = await request('/pool?limit=100');
  assert.equal(newest.length, 100);
  assert.deepEqual(newest.map(({ id }) => id), (await request('/pool')).slice(0, 100).map(({ id }) => id));
  for (const limit of ['abc', '0', '9999']) assert.equal((await request('/pool?limit=' + limit)).length, 500, limit);
});

async function post(route, body) {
  const response = await fetch(baseUrl + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, json: await response.json() };
}

test('POST /pool/seen counts a term once per line, at most twice a day, and retires it at retireAfter', async () => {
  pool.add({ term: 'Break a leg!', context: 'Break a leg tonight.' });
  const norm = 'break a leg';
  const row = () => db.prepare('SELECT seen, retired_at FROM pool WHERE term_norm = ?').get(norm);
  const seenRows = () => db.prepare('SELECT line_hash, day FROM pool_seen WHERE term_norm = ?').all(norm);
  // GET /pool?active=1 filters on retired_at (tested above); its 2000 cap is full of later test rows here.
  const active = () => !!db.prepare('SELECT 1 FROM pool WHERE term_norm = ? AND retired_at IS NULL').get(norm);
  // Move today's encounters to an earlier day, so today's limit starts again.
  const nextDay = () => db.prepare("UPDATE pool_seen SET day = '2000-01-01' WHERE term_norm = ?").run(norm);
  const seen = async (line, terms = [norm]) => (await post('/pool/seen', { terms, line })).json.counted;

  assert.deepEqual(await post('/pool/seen', { terms: [norm], line: 'Break a leg tonight!' }), { status: 200, json: { ok: true, counted: 1 } });
  // The same line again: only letters and digits count (case, spacing, punctuation and apostrophes do not);
  // the original term spelling works; an unknown term is ignored.
  for (const line of ['break  a LEG, tonight.', ' Break a leg tonight… ', 'BREAK A LEG TONIGHT']) {
    assert.equal(await seen(line, ['Break a leg!', 'no such term']), 0, line);
  }
  assert.equal(await seen('You’ll break a leg.'), 1);
  assert.equal(await seen("You'll break a leg!"), 0);
  assert.deepEqual({ ...row() }, { seen: 2, retired_at: null });
  assert.equal(seenRows().length, 2);
  assert.match(seenRows()[0].day, /^\d{4}-\d{2}-\d{2}$/u);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pool_seen WHERE term_norm = 'no such term'").get().n, 0);

  // At most two encounters a day: a third new line today is not counted (nor remembered).
  assert.equal(await seen("You'll break a leg, kid."), 0);
  assert.equal(seenRows().length, 2);
  nextDay();
  assert.equal(await seen("You'll break a leg, kid."), 1);

  // A batch from the background on a new day: duplicates count once, the daily limit still holds.
  nextDay();
  const items = [3, 3, 4, 5].map((n) => ({ terms: [norm], line: `Line ${n}: break a leg.` }));
  assert.equal((await post('/pool/seen', { items })).json.counted, 2);
  assert.deepEqual({ ...row() }, { seen: 5, retired_at: null });
  nextDay();
  assert.equal((await post('/pool/seen', { items: [5, 6].map((n) => ({ terms: [norm], line: `Line ${n}: break a leg.` })) })).json.counted, 2);
  assert.deepEqual({ ...row() }, { seen: 7, retired_at: null });
  assert.equal(active(), true);

  nextDay();
  assert.equal(await seen('Line 7: break a leg.'), 1);
  assert.equal(pool.retireAfter, 8);
  assert.equal(row().seen, 8);
  assert.ok(Date.parse(row().retired_at) > Date.now() - 60_000);
  assert.equal(active(), false);

  // A retired term is no longer counted.
  nextDay();
  const retiredAt = row().retired_at;
  assert.equal(await seen('Line 9: break a leg.'), 0);
  assert.deepEqual({ ...row() }, { seen: 8, retired_at: retiredAt });
  assert.equal(seenRows().length, 8);

  // A new mark of the term is a clean restart: active again, its encounters forgotten.
  await request('/marks', { kind: 'word', term: 'break a leg', text: 'Go on, break a leg.', clientId: 'leg-again' });
  assert.deepEqual({ ...row() }, { seen: 0, retired_at: null });
  assert.equal(seenRows().length, 0);
  assert.equal(active(), true);
  assert.equal(await seen('Line 3: break a leg.'), 1);
  assert.deepEqual({ ...row() }, { seen: 1, retired_at: null });
});

test('POST /pool/seen rejects malformed bodies and caps their size', async () => {
  for (const body of [{}, { terms: 'x', line: 'x' }, { terms: ['x'] }, { terms: ['x'], line: 5 }, { items: 'x' }, { items: [{ terms: ['x'] }] }]) {
    assert.equal((await post('/pool/seen', body)).status, 400, JSON.stringify(body));
  }
  // 'item N' rows are active (added by the GET /pool test); one encounter each.
  const many = Array.from({ length: 150 }, (_, i) => ({ terms: [`item ${i + 1}`], line: `Seen item ${i + 1}.` }));
  assert.equal((await post('/pool/seen', { items: many })).json.counted, 100);
});
