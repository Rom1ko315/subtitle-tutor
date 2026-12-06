'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { before, beforeEach, after, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createMarkKeyFilter } = require('../../extension/lib/mark-key');

let tmp, app, db, lm, server, url;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-marks-'));
  process.env.ST_DATA_DIR = tmp;
  process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
  process.env.ST_LOG_DIR = path.join(tmp, 'logs');
  ({ app } = require('../server'));
  ({ db } = require('../learning/db'));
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

async function request(route, body, status = 200) {
  const options = { signal: AbortSignal.timeout(5000) };
  if (body !== undefined) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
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
    { kind: 'word' }, { kind: 'page', text: '   ' },
  ]) {
    assert.equal((await request('/marks', body, 400)).error, 'Invalid mark');
  }
  for (const query of ['limit=0', 'limit=1.5', 'limit=2&limit=3', 'unreviewed=true']) {
    assert.equal((await request('/marks?' + query, undefined, 400)).error, 'Invalid marks filter');
  }
  assert.deepEqual(await request('/marks'), { marks: [] });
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
    lang: video.lang, term: '', reviewed_at: null, review_id: null,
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

test('a failed dictionary lookup creates no mark', async (t) => {
  t.mock.method(lm, 'chat', async () => { throw Object.assign(new Error('LM Studio down'), { code: 'local_unavailable' }); });
  const response = await fetch(url + '/dictionary', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word: 'failed' }), signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.ok, false);
  await response.json();
  assert.deepEqual(await request('/marks'), { marks: [] });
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
