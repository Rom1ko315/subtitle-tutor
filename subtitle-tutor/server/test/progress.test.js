'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, beforeEach, test } = require('node:test');
const { once } = require('node:events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-progress-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const { app } = require('../server');
const { db } = require('../learning/db');
const { dayString } = require('../learning/review');
const progress = require('../learning/progress');
const settings = require('../settings');

const NOW = Date.now();
const D = 86_400_000;
const dayAt = (n) => dayString(NOW - n * D);
let server, url;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => db.exec('DELETE FROM watch_log; DELETE FROM marks; DELETE FROM channel_fit; DELETE FROM pool'));

const log = (n, kind, channel, lang, seconds, site = 'youtube.com', video = '') =>
  db.prepare('INSERT INTO watch_log (day, kind, site, channel_id, channel, video_id, title, lang, seconds) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(dayAt(n), kind, site, channel, channel, video || channel + n, '', lang, seconds);
const mark = (n, lang = 'en', kind = 'video') =>
  db.prepare('INSERT INTO marks (created_at, kind, text, lang) VALUES (?,?,?,?)').run(new Date(NOW - n * D).toISOString(), kind, 'x', lang);

test('channel_fit table exists and init is idempotent / non-destructive', () => {
  progress.saveFit({ videoId: 'v1', channel: 'A', verdict: 'good' });
  progress.init(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM channel_fit').get().n, 1);
});

test('saveFit keeps one row per video (latest verdict) and rejects bad input', () => {
  progress.saveFit({ videoId: 'v1', channelId: 'c', channel: 'A', verdict: 'good' });
  progress.saveFit({ videoId: 'v1', channelId: 'c', channel: 'A', verdict: 'hard' });
  assert.equal(progress.saveFit({ videoId: '', verdict: 'good' }), false);
  assert.equal(progress.saveFit({ videoId: 'v2', verdict: 'amazing' }), false);
  const rows = db.prepare('SELECT video_id, verdict FROM channel_fit').all();
  assert.deepEqual(rows.map((r) => [r.video_id, r.verdict]), [['v1', 'hard']]);
});

test('stats: hours, week, share, channels, reading tile, background counts as English time', () => {
  log(1, 'video', 'A', 'en', 3600);
  log(2, 'video', 'B', 'en', 1800);
  log(3, 'reading', '', 'en', 1800, 'site.org', 'r');
  log(20, 'video', 'A', 'en', 3600);
  log(1, 'video', 'R', 'ru', 3600);
  log(1, 'video', 'X', 'excluded', 9999);
  const s = progress.stats(NOW);
  assert.equal(s.enHours, 3);
  assert.equal(s.weekEnHours, 2);
  assert.equal(s.readingHours, 0.5);
  assert.equal(s.enShare, 3 / 4);
  assert.equal(s.weekEnShare, 2 / 3);
  assert.equal(s.topics, 3); // A, B, site.org
});

test('stats: mark density per 10 min of English video, last 30 days, video marks only', () => {
  log(1, 'video', 'A', 'en', 1200);
  log(5, 'video', 'A', 'en', 600);
  log(40, 'video', 'A', 'en', 6000); // outside 30 days
  log(2, 'reading', '', 'en', 6000, 'site.org', 'r'); // reading time is not video time
  for (let i = 0; i < 3; i++) mark(i + 1);
  mark(50); mark(2, 'en', 'reading'); mark(2, 'ru');
  assert.equal(progress.stats(NOW).markDensity, 1); // 3 marks / 30 min * 10
  db.exec('DELETE FROM watch_log');
  assert.equal(progress.stats(NOW).markDensity, null);
});

test('stats: pool active / retired', () => {
  const p = (term, retired) => db.prepare("INSERT INTO pool (term, term_norm, origin, added_at, last_mark_at, retired_at) VALUES (?,?,'mark',?,?,?)")
    .run(term, term, 'a', 'a', retired);
  p('a', null); p('b', null); p('c', '2026-01-01');
  assert.deepEqual(progress.stats(NOW).pool, { active: 2, retired: 1 });
});

test('channels: verdict counts per channel and distinct days from the review query', () => {
  log(1, 'video', 'A', 'en', 100); log(2, 'video', 'A', 'en', 100); log(3, 'video', 'A', 'en', 100);
  log(1, 'video', 'B', 'en', 100);
  for (const [v, verdict] of [['1', 'good'], ['2', 'good'], ['3', 'good'], ['4', 'challenging']]) progress.saveFit({ videoId: v, channel: 'A', verdict });
  const list = progress.stats(NOW).channels;
  const a = list.find((c) => c.name === 'A');
  assert.equal(a.days, 3);
  assert.deepEqual(a.fit, { good: 3, challenging: 1 });
  assert.deepEqual(list.find((c) => c.name === 'B').fit, {});
  const review = require('../learning/review');
  assert.deepEqual(review.channelDays(NOW, 3).map(({ name, days }) => [name, days]), [['A', 3], ['B', 1]]);
});

test('/learning/fit stores the verdict when a video is named; /learning/progress and export carry the journal', async () => {
  db.prepare("INSERT OR REPLACE INTO profile (target, overall, vocabulary, listening) VALUES ('en', 3, 3, 3)").run();
  const lines = Array.from({ length: 30 }, (_, i) => ({ text: 'The quick brown fox jumps over the lazy dog again', start: i * 3, end: i * 3 + 2 }));
  const body = { targetLang: 'en', nativeLang: 'ru', lang: 'en', lines, videoId: 'vid9', channelId: 'Chan X', channel: 'Chan X' };
  const r = await (await fetch(url + '/learning/fit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  assert.ok(r.fit.verdict);
  const row = db.prepare('SELECT * FROM channel_fit WHERE video_id = ?').get('vid9');
  assert.equal(row.channel, 'Chan X');
  assert.equal(row.verdict, r.fit.verdict);
  log(1, 'video', 'Chan X', 'en', 600);
  const g = await (await fetch(url + '/learning/progress?targetLang=en&nativeLang=ru')).json();
  assert.equal(g.journal.channels[0].name, 'Chan X');
  const md = await (await fetch(url + '/learning/export.md?targetLang=en&nativeLang=ru')).text();
  assert.match(md, /меток на 10 мин/);
  assert.match(md, /Chan X/);
  assert.doesNotMatch(md, /подряд|не было активности/);
});

test('plural helper for days', () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22].map((n) => progress.daysWord(n)), ['1 день', '2 дня', '5 дней', '11 дней', '21 день', '22 дня']);
});

test('pool.counts reports retired', () => {
  assert.deepEqual(Object.keys(require('../learning/pool').counts()).sort(), ['active', 'retired', 'total']);
});

test('no data: zeros, density null, empty channels', () => {
  const s = progress.stats(NOW);
  assert.deepEqual([s.enHours, s.weekEnHours, s.readingHours, s.enShare, s.weekEnShare, s.topics, s.markDensity, s.channels.length], [0, 0, 0, 0, 0, 0, null, 0]);
  assert.deepEqual(s.pool, { active: 0, retired: 0 });
});

test('only reading: reading tile, no density, no channels', () => {
  log(1, 'reading', '', 'en', 1800, 'site.org', 'r');
  const s = progress.stats(NOW);
  assert.equal(s.readingHours, 0.5);
  assert.equal(s.enHours, 0.5);
  assert.equal(s.markDensity, null);
  assert.equal(s.channels.length, 0);
});

test('only Russian: no English time, share 0', () => {
  log(1, 'video', 'R', 'ru', 3600);
  const s = progress.stats(NOW);
  assert.equal(s.enHours, 0);
  assert.equal(s.enShare, 0);
  assert.equal(s.topics, 0);
  assert.equal(s.channels.length, 0);
});

test('channelDays: 60-day window boundary', () => {
  log(59, 'video', 'In', 'en', 100);
  log(60, 'video', 'Out', 'en', 100);
  assert.deepEqual(require('../learning/review').channelDays(NOW, 5).map((c) => c.name), ['In']);
});

test('density: an empty-lang mark counts only when its video has English watch time', () => {
  log(1, 'video', 'A', 'en', 600, 'youtube.com', 'envid');
  log(1, 'video', 'R', 'ru', 600, 'youtube.com', 'ruvid'); // non-English: video_id is stored empty in real data
  db.prepare("UPDATE watch_log SET video_id = '' WHERE lang = 'ru'").run();
  const m = (video) => db.prepare("INSERT INTO marks (created_at, kind, text, lang, video_id) VALUES (?, 'video', 'x', '', ?)").run(new Date(NOW - D).toISOString(), video);
  m('envid'); m('ruvid'); m('ruvid');
  assert.equal(progress.stats(NOW).markDensity, 1); // 1 mark / 10 min of English video
});

test('fit verdicts follow channel_id across a rename', () => {
  db.prepare("INSERT INTO watch_log (day, kind, site, channel_id, channel, video_id, title, lang, seconds) VALUES (?, 'video', 'youtube.com', 'cA', 'New name', 'v1', '', 'en', 100)").run(dayAt(1));
  progress.saveFit({ videoId: 'v1', channelId: 'cA', channel: 'Old name', verdict: 'good' });
  progress.saveFit({ videoId: 'v2', channelId: 'cA', channel: 'New name', verdict: 'hard' });
  assert.deepEqual(progress.stats(NOW).channels[0].fit, { good: 1, hard: 1 });
});

test('assessment off: /profile creates the self profile, then /fit logs a row', async () => {
  assert.equal(settings.get().features.assessment, false);
  db.exec('DELETE FROM profile');
  const p = await (await fetch(url + '/learning/profile?targetLang=en&nativeLang=ru')).json();
  assert.ok(p.profile && p.profile.overall != null);
  const lines = Array.from({ length: 30 }, (_, i) => ({ text: 'The quick brown fox jumps over the lazy dog again', start: i * 3, end: i * 3 + 2 }));
  await fetch(url + '/learning/fit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetLang: 'en', nativeLang: 'ru', lang: 'en', lines, videoId: 'vOff', channelId: 'c', channel: 'C' }) });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM channel_fit WHERE video_id = ?').get('vOff').n, 1);
});

test('export.md with assessment off has no level, history, words or mistakes blocks', async () => {
  db.prepare("INSERT OR REPLACE INTO profile (target, overall, vocabulary, listening) VALUES ('en', 3, 3, 3)").run();
  db.prepare("INSERT INTO assessments (target, at, kind, overall) VALUES ('en', 1, 'initial', 3)").run();
  const md = await (await fetch(url + '/learning/export.md?targetLang=en&nativeLang=ru')).text();
  for (const h of ['Текущий уровень', 'История оценок', 'Выучено слов', 'Ошибки', 'Над чем работаем']) assert.ok(!md.includes(h), h);
  assert.match(md, /## Журнал/);
});
