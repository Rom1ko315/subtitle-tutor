'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { before, beforeEach, after, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createMarkKeyFilter } = require('../../extension/lib/mark-key');

let tmp, app, db, lm, server, url, migratedRow;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-marks-'));
  process.env.ST_DATA_DIR = tmp;
  process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
  process.env.ST_LOG_DIR = path.join(tmp, 'logs');
  const legacyDb = new DatabaseSync(process.env.ST_LEARNING_DB);
  legacyDb.exec(`
    CREATE TABLE marks (
      id INTEGER PRIMARY KEY, created_at TEXT, kind TEXT, t REAL, text TEXT,
      prev TEXT, next TEXT, source TEXT, video_id TEXT, channel_id TEXT, channel TEXT,
      title TEXT, url TEXT, lang TEXT, term TEXT, reviewed_at TEXT, review_id INTEGER
    );
    INSERT INTO marks (id, kind, text) VALUES (9, 'page', 'Existing mark');
  `);
  legacyDb.close();
  ({ app } = require('../server'));
  ({ db } = require('../learning/db'));
  migratedRow = db.prepare('SELECT id, kind, text, client_id, alt_text, alt_source, text_lang, alt_lang FROM marks WHERE id = 9').get();
  lm = require('../lmstudio');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

beforeEach(() => db.exec('DELETE FROM marks'));

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db?.close();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true });
});

async function request(route, body, status = 200, method = 'POST') {
  const options = { signal: AbortSignal.timeout(5000) };
  if (body !== undefined) Object.assign(options, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const response = await fetch(url + route, options);
  const json = await response.json();
  assert.equal(response.status, status, JSON.stringify(json));
  return json;
}

const video = {
  kind: 'video', t: 12.5, text: 'Current line', prev: 'Previous line', next: 'Next line', source: 'youtube',
  videoId: 'yt:example', channelId: 'UCexample', channel: 'Example channel', title: 'Title',
  url: 'https://www.youtube.com/watch?v=example', lang: 'en',
};

test('only paired command and fallback events within 300 ms are deduplicated', () => {
  const accept = createMarkKeyFilter();
  assert.equal(accept(undefined, 0), true);
  assert.equal(accept('right', 299), false);
  assert.equal(accept('right', 310), true);
  assert.equal(accept('m', 320), true);
  assert.equal(accept(undefined, 325), false);
  assert.equal(accept(undefined, 330), true);
  assert.equal(accept('right', 630), true);
  assert.equal(accept('right', 640), true);
});

test('validates marks and list filters without storing invalid rows', async () => {
  for (const body of [
    {}, { ...video, kind: 'unknown' }, { ...video, t: -1 }, { ...video, t: '2' }, { ...video, t: null },
    { ...video, source: 'unknown' }, { ...video, text: [] }, { ...video, videoId: {} },
    { kind: 'word' }, { kind: 'page', text: '   ' }, { ...video, clientId: {} }, { ...video, clientId: '' },
  ]) {
    assert.equal((await request('/marks', body, 400)).error, 'Invalid mark');
  }
  for (const query of ['limit=0', 'limit=1.5', 'limit=2&limit=3', 'unreviewed=true']) {
    assert.equal((await request('/marks?' + query, undefined, 400)).error, 'Invalid marks filter');
  }
  assert.deepEqual(await request('/marks'), { marks: [] });
});

test('the actual ephemeral listener rejects foreign Host headers even without Origin', async () => {
  const { port } = server.address();
  async function get(host, route) {
    return new Promise((resolve, reject) => {
      const req = http.get({ hostname: '127.0.0.1', port, path: route, headers: { Host: host }, timeout: 5000 }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.once('error', reject);
      req.once('timeout', () => req.destroy(new Error('Timed out waiting for response')));
    });
  }
  for (const route of ['/marks', '/journal/summary', '/learning/export.md']) {
    assert.equal(await get(`example.test:${port}`, route), 403);
  }
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
    assert.equal(await get(host, '/marks'), 200);
  }
});

test('migrates existing marks and deduplicates concurrent retries by client ID', async () => {
  assert.deepEqual({ ...migratedRow }, {
    id: 9, kind: 'page', text: 'Existing mark', client_id: null, alt_text: null, alt_source: null,
    text_lang: null, alt_lang: null,
  });
  const mark = { ...video, clientId: 'video-one' };
  const [first, retry] = await Promise.all([request('/marks', mark), request('/marks', mark)]);
  assert.equal(first.ok, true);
  assert.deepEqual(retry, first);
  assert.deepEqual(await request('/marks', { ...mark, text: 'changed on retry' }), first);
  const distinct = await request('/marks', { ...mark, clientId: 'video-two' });
  assert.notEqual(distinct.id, first.id);
  const { marks } = await request('/marks');
  assert.deepEqual(marks.map(({ id, text }) => ({ id, text })), [
    { id: distinct.id, text: video.text }, { id: first.id, text: video.text },
  ]);
});

test('stores the mark metadata and caps cue text at 500 characters', async () => {
  const { ok, id } = await request('/marks', { ...video, text: 'a'.repeat(501), reviewed_at: 'ignored', review_id: 7 });
  assert.equal(ok, true);
  const { marks: [row] } = await request('/marks');
  assert.equal(new Date(row.created_at).toISOString(), row.created_at);
  assert.deepEqual(row, {
    id, created_at: row.created_at, kind: video.kind, t: video.t, text: 'a'.repeat(500),
    prev: video.prev, next: video.next, source: video.source, video_id: video.videoId,
    channel_id: video.channelId, channel: video.channel, title: video.title, url: video.url,
    lang: video.lang, term: '', reviewed_at: null, review_id: null, alt_text: null, alt_source: null,
    text_lang: null, alt_lang: null,
  });
});

test('saves video marks without captions and page selections without playback time', async () => {
  await request('/marks', { kind: 'video', t: 0, text: '', source: 'none' });
  await request('/marks', { kind: 'page', text: 'Selected sentence', source: 'dom', url: video.url });
  const { marks } = await request('/marks');
  assert.deepEqual(marks.map(({ kind, t, text, source }) => ({ kind, t, text, source })), [
    { kind: 'page', t: null, text: 'Selected sentence', source: 'dom' },
    { kind: 'video', t: 0, text: '', source: 'none' },
  ]);
});

test('PATCH fills a blind mark by client ID and preserves the first fill', async () => {
  const { id } = await request('/marks', {
    ...video, clientId: 'blind-mark', text: '', prev: '', next: '', source: 'none',
  });
  const fill = { text: 'Поздняя реплика', prev: 'До', next: 'После', source: 'youtube-late' };
  assert.deepEqual(await request('/marks/client/blind-mark', { ...fill, lang: 'ru' }, 200, 'PATCH'), { ok: true });
  await request('/marks/' + id, { ...fill, text: 'Replacement', prev: '', next: '', lang: 'en' }, 200, 'PATCH');
  const { marks: [row] } = await request('/marks');
  const { text, prev, next, source, text_lang, t, url, lang } = row;
  assert.deepEqual({ text, prev, next, source, text_lang, t, url, lang }, {
    ...fill, text_lang: 'ru', t: video.t, url: video.url, lang: video.lang,
  });
});

test('PATCH preserves ASR context and accepts one alternate via either identifier', async () => {
  const mark = { ...video, text: 'Текущая реплика', lang: 'ru', source: 'asr', clientId: 'asr-mark' };
  const { id } = await request('/marks', mark);
  const alternate = { alt_text: 'Другая реплика', alt_source: 'youtube-asr' };
  assert.deepEqual(await request('/marks/' + id, {
    text: 'Overwrite', prev: '', next: '', source: 'youtube-late', ...alternate, lang: 'ru-RU',
  }, 200, 'PATCH'), { ok: true });
  await request('/marks/client/asr-mark', { alt_text: 'Changed', alt_source: 'youtube', lang: 'en' }, 200, 'PATCH');
  const { marks: [row] } = await request('/marks');
  const { text, prev, next, source, alt_text, alt_source, alt_lang, text_lang, lang } = row;
  assert.deepEqual({ text, prev, next, source, alt_text, alt_source, alt_lang, text_lang, lang }, {
    text: mark.text, prev: mark.prev, next: mark.next, source: 'asr', ...alternate,
    alt_lang: 'ru-RU', text_lang: null, lang: 'ru',
  });
});

test('PATCH handles legacy null text and rejects invalid patches and missing marks', async () => {
  db.prepare("INSERT INTO marks (id, kind, t) VALUES (9, 'video', 2)").run();
  await request('/marks/9', { alt_text: '   ', alt_source: 'youtube' }, 400, 'PATCH');
  await request('/marks/9', { alt_text: 'Alternate' }, 400, 'PATCH');
  await request('/marks/9', { text: 'Fill', next: [] }, 400, 'PATCH');
  await request('/marks/9', { text: 'Fill', source: 'youtube', lang: 'en' }, 400, 'PATCH');
  await request('/marks/9', { text: 'Fill', source: 'youtube-late', lang: {} }, 400, 'PATCH');
  await request('/marks/9', { source: 'youtube-late' }, 400, 'PATCH');
  await request('/marks/9', { text: 'Fill', source: 'youtube-late' }, 200, 'PATCH');
  const { marks: [row] } = await request('/marks');
  assert.equal(row.text, 'Fill');
  assert.equal(row.alt_text, null);
  await request('/marks/client/missing', { text: 'Fill' }, 404, 'PATCH');
  await request('/marks/10', { text: 'Fill' }, 404, 'PATCH');
});

test('mark diagnostics validate and record a reason, mark type, source and client ID', async (t) => {
  const diag = require('../diag');
  const record = t.mock.method(diag, 'record', () => {});
  const payload = { source: 'none', reason: 'wrong_lang', mark: 'asr', clientId: 'diag-mark' };
  for (const [body, status] of [
    [{ ...payload, reason: 'unexpected' }, 400],
    [{ ...payload, mark: 'youtube' }, 400],
    [{ ...payload, clientId: '' }, 400],
    [{ ...payload, source: 'unexpected' }, 400],
    [payload, 204],
  ]) {
    const response = await fetch(url + '/diag/mark-late-text', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.status, status);
  }
  assert.deepEqual(record.mock.calls.map(({ arguments: args }) => args), [['mark-late-text', payload]]);
});

test('applies the newest-first limit after filtering out reviewed marks', async () => {
  const { id: first } = await request('/marks', video);
  const { id: second } = await request('/marks', video);
  const { id: reviewed } = await request('/marks', video);
  db.prepare('UPDATE marks SET reviewed_at = ?, review_id = ? WHERE id = ?').run(new Date().toISOString(), 1, reviewed);
  assert.deepEqual((await request('/marks?limit=1')).marks.map((row) => row.id), [reviewed]);
  assert.deepEqual((await request('/marks?unreviewed=1&limit=1')).marks.map((row) => row.id), [second]);
  assert.deepEqual((await request('/marks?unreviewed=1')).marks.map((row) => row.id), [second, first]);
});

test('a successful dictionary lookup saves the word and its context in both places', async (t) => {
  t.mock.method(lm, 'chat', async () => ({ text: '{"word":"current","meaning":"present"}' }));
  const body = { ...video, word: 'current', context: 'The current line' };
  assert.equal((await request('/dictionary', body)).meaning, 'present');
  const { marks: [row] } = await request('/marks');
  assert.equal(row.kind, 'word');
  assert.equal(row.term, body.word);
  assert.equal(row.text, body.context);
  assert.equal(row.video_id, body.videoId);
  assert.equal(row.channel_id, body.channelId);
  assert.equal(row.t, body.t);
  assert.equal(row.prev, body.prev);
  assert.equal(row.next, body.next);
  assert.equal(row.source, body.source);
  assert.equal((await request('/vocab')).items[0].context, body.context);
  const vocabFile = path.join(tmp, 'vocab.json');
  let saved;
  for (let attempt = 0; attempt < 20 && !saved; attempt++) {
    try { saved = JSON.parse(await fs.readFile(vocabFile, 'utf8')); } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      await delay(20);
    }
  }
  assert.equal(saved?.[0]?.word, body.word);

  await request('/dictionary', { ...body, save: false });
  assert.equal((await request('/marks')).marks.length, 1);
  assert.equal((await request('/vocab')).items[0].count, 1);
});

test('saves the word before an unavailable lookup and respects save: false', async (t) => {
  const seen = [];
  t.mock.method(lm, 'chat', async () => {
    seen.push(db.prepare('SELECT term, text FROM marks').all().map((row) => ({ ...row })));
    throw Object.assign(new Error('LM Studio down'), { code: 'local_unavailable' });
  });
  const body = { word: 'failed', context: 'The lookup failed.' };
  assert.equal((await request('/dictionary', body, 503)).error, 'local_unavailable');
  assert.equal((await request('/dictionary', { word: 'unsaved', save: false }, 503)).error, 'local_unavailable');
  assert.deepEqual(seen, [[{ term: body.word, text: body.context }], [{ term: body.word, text: body.context }]]);
  assert.equal((await request('/marks')).marks.length, 1);
});

test('dictionary and mark submissions share the word mark client ID', async (t) => {
  t.mock.method(lm, 'chat', async () => ({ text: '{"word":"shared","meaning":"used in common"}' }));
  const clientId = 'word-click';
  const mark = { kind: 'word', term: 'shared', text: 'Shared context', clientId };
  const { id } = await request('/marks', mark);
  const result = await request('/dictionary', { word: mark.term, context: mark.text, clientId });
  assert.equal(result.meaning, 'used in common');
  assert.deepEqual((await request('/marks')).marks.map((row) => row.id), [id]);
});

test('a failed mark insert preserves the successful lookup and vocabulary entry', async (t) => {
  t.mock.method(lm, 'chat', async () => ({ text: '{"word":"retained","meaning":"kept"}' }));
  const insert = t.mock.method(require('../learning/marks'), 'saveMark', () => {
    throw new Error('database busy');
  });
  const result = await request('/dictionary', { word: 'retained', context: 'A retained entry' });
  assert.equal(result.meaning, 'kept');
  assert.equal(insert.mock.callCount(), 1);
  assert.ok((await request('/vocab')).items.some(({ word }) => word === 'retained'));
  assert.deepEqual(await request('/marks'), { marks: [] });
});

test('reading marks preserve page metadata and their own limits without playback time', async () => {
  const mark = {
    kind: 'reading', term: 'a'.repeat(81), text: 'b'.repeat(401), title: 'Discussion',
    url: video.url, lang: 'en', videoId: video.videoId, clientId: 'reading-one',
  };
  await request('/marks', { ...mark, term: '' }, 400);
  await request('/marks', { ...mark, text: '' }, 400);
  const { id } = await request('/marks', mark);
  assert.deepEqual(await request('/marks', mark), { ok: true, id });
  const { marks: [row] } = await request('/marks');
  const { kind, term, text, title, url, lang, video_id, t, alt_text, source } = row;
  assert.deepEqual({ kind, term, text, title, url, lang, video_id, t, alt_text, source }, {
    kind: 'reading', term: 'a'.repeat(80), text: 'b'.repeat(400), title: mark.title, url: mark.url,
    lang: 'en', video_id: mark.videoId, t: null, alt_text: null, source: 'selection',
  });
});

test('a reading mark adds no pool row while a word mark still does', async () => {
  const poolRow = db.prepare('SELECT term, mark_id FROM pool WHERE term_norm = ?');
  const { id: readingId } = await request('/marks', {
    kind: 'reading', term: 'reading only phrase', text: 'A reading only phrase sits here.', source: 'selection',
    url: 'https://example.test/article', lang: 'en', clientId: 'reading-no-pool',
  });
  assert.ok(readingId);
  assert.equal(poolRow.get('reading only phrase'), undefined);
  assert.equal((await request('/marks')).marks[0].source, 'selection');

  const { id: wordId } = await request('/marks', {
    kind: 'word', term: 'pooled word', text: 'A pooled word sits here.', source: 'youtube', clientId: 'word-pool',
  });
  assert.deepEqual({ ...poolRow.get('pooled word') }, { term: 'pooled word', mark_id: wordId });
});
