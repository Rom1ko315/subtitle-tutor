'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, beforeEach, after, test } = require('node:test');
const { once } = require('node:events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-journal-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const { app } = require('../server');
const settings = require('../settings');
const { db, day } = require('../learning/db');

let server;
let url;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port + '/journal';
});
beforeEach(() => db.exec('DELETE FROM watch_log; DELETE FROM watch_items_seen'));
after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function request(route, items) {
  const options = { signal: AbortSignal.timeout(5000) };
  if (items) Object.assign(options, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const response = await fetch(url + route, options);
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

const video = {
  kind: 'video', site: 'www.youtube.com', channelId: 'UCvideo', channel: 'Video channel',
  videoId: 'abc', title: 'Title', lang: 'en', seconds: 12.5,
};

test('upserts fractional seconds per item, clamps each item, and defaults to the local day', async () => {
  await request('/watch', [video, { ...video, seconds: -100 }, { ...video, seconds: 1200 }]);
  await request('/watch', [{ ...video, title: '', seconds: 3 }]);
  const rows = db.prepare('SELECT day, title, video_id, seconds FROM watch_log').all();
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { day: day(), title: 'Title', video_id: 'abc', seconds: 915.5 },
  ]);
  await request('/watch', [
    { ...video, seconds: -100, videoId: 'clamped-to-zero', id: 'ignored-negative' },
    { ...video, seconds: 0, videoId: 'already-zero', id: 'ignored-zero' },
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM watch_log WHERE video_id != 'abc'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM watch_items_seen').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM practice').get().n, 0);
});

test('posting the same batch twice adds each client item once', async () => {
  const batch = [{ ...video, id: 'chunk-a' }, { ...video, id: 'chunk-b', seconds: 7.5 }];
  await request('/watch', batch);
  await request('/watch', batch);
  assert.equal(db.prepare('SELECT seconds FROM watch_log').get().seconds, 20);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM watch_items_seen').get().n, 2);
});

test('legacy batches without client IDs still add seconds on each request', async () => {
  await request('/watch', [video]);
  await request('/watch', [video]);
  assert.equal(db.prepare('SELECT seconds FROM watch_log').get().seconds, 25);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM watch_items_seen').get().n, 0);
});

test('watch writes prune item IDs older than 30 days', async () => {
  const now = Date.now();
  const dateAgo = (days) => new Date(now - days * 86_400_000).toISOString();
  const seed = db.prepare('INSERT INTO watch_items_seen (id, at) VALUES (?, ?)');
  seed.run('stale', dateAgo(31));
  seed.run('recent', dateAgo(29));
  await request('/watch', [{ ...video, id: 'fresh' }]);
  assert.deepEqual(db.prepare('SELECT id FROM watch_items_seen ORDER BY id').all().map(({ id }) => id), ['fresh', 'recent']);
});

test('excludes channel names and IDs case-insensitively and strips non-English video metadata', async (t) => {
  const config = settings.get();
  t.mock.method(settings, 'get', () => ({ ...config, journal: { excludeChannels: ['skip NAME', 'uCskip'] } }));
  await request('/watch', [
    { ...video, channelId: 'name', channel: 'Skip Name' },
    { ...video, channelId: 'UCskip', channel: 'Unrelated name' },
    { ...video, channelId: 'foreign', lang: 'es' },
    { ...video, channelId: 'foreign', lang: 'es', videoId: 'other', title: 'Other' },
    { ...video, channelId: 'music', lang: 'excluded' },
  ]);
  const rows = db.prepare('SELECT channel_id, title, video_id, lang, seconds FROM watch_log ORDER BY channel_id').all();
  assert.deepEqual(rows.map((r) => [r.channel_id, r.title, r.video_id, r.lang, r.seconds]), [
    ['UCskip', '', '', 'excluded', 12.5],
    ['foreign', '', '', 'es', 25],
    ['music', '', '', 'excluded', 12.5],
    ['name', '', '', 'excluded', 12.5],
  ]);
});

test('summary uses non-excluded totals and shares, seven local dates and the last 30 days by channel', async () => {
  const date = new Date();
  const ago = (n) => day(new Date(date.getFullYear(), date.getMonth(), date.getDate() - n, 12));
  assert.deepEqual(await request('/summary'), {
    totalHours: 0, enHours: 0, weekHours: 0, weekEnHours: 0, enShare: 0, weekEnShare: 0, byChannel: [],
  });
  await request('/watch', [
    { ...video, day: ago(6), seconds: 900 },
    { ...video, day: ago(7), seconds: 900 },
    { ...video, day: ago(30), channelId: 'old', channel: 'Old English', seconds: 900 },
    { ...video, day: ago(29), kind: 'reading', site: 'example.com', channelId: 'example.com', channel: 'Example', lang: 'en', seconds: 900 },
    { ...video, day: ago(0), channelId: 'unknown', channel: 'Unknown', lang: 'unknown', seconds: 900 },
    { ...video, day: ago(0), channelId: 'music', channel: 'Music', lang: 'excluded', seconds: 900 },
    { ...video, day: ago(-1), channelId: 'future', channel: 'Future', seconds: 900 },
  ]);
  assert.deepEqual(await request('/summary'), {
    totalHours: 1.25, enHours: 1, weekHours: 0.5, weekEnHours: 0.25, enShare: 0.8, weekEnShare: 0.5,
    byChannel: [
      { channel: 'Video channel', lang: 'en', hours: 0.5 },
      { channel: 'Example', lang: 'en', hours: 0.25 },
      { channel: 'Music', lang: 'excluded', hours: 0.25 },
      { channel: 'Unknown', lang: 'unknown', hours: 0.25 },
    ],
  });
});

test('channel breakdown returns the 20 largest hour totals', async () => {
  await request('/watch', Array.from({ length: 22 }, (_, i) => ({
    ...video, channelId: `channel-${i}`, channel: `Channel ${i}`, seconds: (i + 1) * 10,
  })));
  const { byChannel } = await request('/summary');
  assert.equal(byChannel.length, 20);
  assert.equal(byChannel[0].channel, 'Channel 21');
  assert.equal(byChannel[19].channel, 'Channel 2');
});

const reading = (site, lang = 'en') => ({
  kind: 'reading', site, channelId: site, channel: site, lang, title: 'The article', seconds: 12.5,
});

test('stores English reading and discards excluded, Russian and unknown reading time', async () => {
  await request('/watch', [
    reading('example.com'), reading('example.com', 'ru'), reading('example.com', 'unknown'),
    ...['docs.example.com', 'developer.example.com', 'learn.microsoft.com', 'api.github.com',
      'stackoverflow.com', 'GITHUB.COM.'].map((host) => reading(host)),
    reading('notgithub.com'), reading('mydocs.example.com'),
    { ...video, site: 'github.com' },
  ]);
  const rows = db.prepare('SELECT kind, site, channel, title, video_id, lang, seconds FROM watch_log ORDER BY kind, site').all();
  assert.deepEqual(rows.map((r) => Object.values(r)), [
    ...['example.com', 'mydocs.example.com', 'notgithub.com'].map((site) =>
      ['reading', site, site, 'The article', '', 'en', 12.5]),
    ['video', 'github.com', video.channel, video.title, video.videoId, 'en', 12.5],
  ]);
});

test('reading site exclusions follow the owner configuration', async (t) => {
  const config = settings.get();
  t.mock.method(settings, 'get', () => ({ ...config, journal: { excludeSites: [' local.test ', 'manual.'] } }));
  await request('/watch', ['github.com', 'sub.local.test', 'www.manual.example.com'].map((host) => reading(host)));
  assert.deepEqual(db.prepare('SELECT site FROM watch_log').all().map(({ site }) => site), ['github.com']);
});
