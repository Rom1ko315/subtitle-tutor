'use strict';

// Journal «Мой прогресс» (Task 11): channel fit log and plain aggregates over watch_log / marks / pool.
// Only facts: no grades, no unreviewed-marks counter, no streaks.

const VERDICTS = ['easy', 'good', 'challenging', 'hard'];
const DAY_MS = 86_400_000;

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS channel_fit (
      day TEXT, channel_id TEXT, channel TEXT, video_id TEXT PRIMARY KEY, verdict TEXT
    );
  `);
}

const clean = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// One row per video: a later verdict replaces the earlier one.
function saveFit({ videoId, channelId, channel, verdict } = {}) {
  const id = clean(videoId, 64);
  if (!id || !VERDICTS.includes(verdict)) return false;
  const { db, day } = require('./db');
  db.prepare(`
    INSERT INTO channel_fit (day, channel_id, channel, video_id, verdict) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET day = excluded.day, verdict = excluded.verdict,
      channel_id = COALESCE(NULLIF(excluded.channel_id, ''), channel_id),
      channel = COALESCE(NULLIF(excluded.channel, ''), channel)
  `).run(day(), clean(channelId), clean(channel), id, verdict);
  return true;
}

// Russian plural for «день»: 1 день, 2 дня, 5 дней, 11 дней, 21 день.
function daysWord(n) {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'день' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'дня' : 'дней';
  return `${n} ${w}`;
}

function stats(now = Date.now()) {
  const { db } = require('./db');
  const { dayString, channelDays } = require('./review');
  const today = dayString(now);
  const weekStart = dayString(now - 6 * DAY_MS);
  const monthStart = dayString(now - 29 * DAY_MS);
  const t = db.prepare(`
    SELECT COALESCE(SUM(seconds), 0) AS total,
      COALESCE(SUM(seconds) FILTER (WHERE lang = 'en'), 0) AS en,
      COALESCE(SUM(seconds) FILTER (WHERE lang = 'en' AND kind = 'reading'), 0) AS reading,
      COALESCE(SUM(seconds) FILTER (WHERE day >= ?), 0) AS week,
      COALESCE(SUM(seconds) FILTER (WHERE day >= ? AND lang = 'en'), 0) AS weekEn,
      COALESCE(SUM(seconds) FILTER (WHERE day >= ? AND lang = 'en' AND kind = 'video'), 0) AS monthVideo
    FROM watch_log WHERE day <= ? AND lang != 'excluded'
  `).get(weekStart, weekStart, monthStart, today);
  const topics = db.prepare(`
    SELECT COUNT(DISTINCT CASE WHEN kind = 'reading' THEN 'r:' || site ELSE 'v:' || channel END) AS n
    FROM watch_log
    WHERE lang = 'en' AND seconds > 0 AND day <= ? AND TRIM(COALESCE(CASE WHEN kind = 'reading' THEN site ELSE channel END, '')) <> ''
  `).get(today).n;
  const monthMarks = db.prepare(`
    SELECT COUNT(*) AS n FROM marks
    WHERE kind = 'video' AND created_at >= ? AND (LOWER(lang) LIKE 'en%' OR (COALESCE(lang, '') = '' AND video_id IN
      (SELECT video_id FROM watch_log WHERE kind = 'video' AND lang = 'en' AND video_id <> '')))
  `).get(new Date(now - 30 * DAY_MS).toISOString()).n;
  // Verdicts are joined by channel_id when present, else by name.
  const byId = new Map(), byName = new Map();
  const add = (map, key, verdict, n) => { if (!map.has(key)) map.set(key, {}); map.get(key)[verdict] = (map.get(key)[verdict] || 0) + n; };
  for (const { channel_id: id, channel, verdict, n } of db.prepare(
    'SELECT channel_id, channel, verdict, COUNT(*) AS n FROM channel_fit GROUP BY channel_id, channel, verdict').all()) {
    if (id) add(byId, id, verdict, Number(n));
    else if (channel) add(byName, channel, verdict, Number(n));
  }
  const channels = channelDays(now, 10).map(({ name, id, days }) => ({ name, days, fit: (id && byId.get(id)) || byName.get(name) || {} }));
  const pool = require('./pool').counts();
  return {
    enHours: t.en / 3600,
    weekEnHours: t.weekEn / 3600,
    readingHours: t.reading / 3600,
    enShare: t.total ? t.en / t.total : 0,
    weekEnShare: t.week ? t.weekEn / t.week : 0,
    topics: Number(topics),
    markDensity: t.monthVideo > 0 ? +(monthMarks / (t.monthVideo / 600)).toFixed(1) : null,
    pool: { active: pool.active, retired: pool.retired },
    channels,
  };
}

module.exports = { init, saveFit, stats, daysWord, VERDICTS };
