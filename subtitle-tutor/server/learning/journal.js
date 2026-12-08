'use strict';

const express = require('express');
const settings = require('../settings');
const { db, day } = require('./db');

const router = express.Router();
const watch = db.prepare(`
  INSERT INTO watch_log (day, kind, site, channel_id, channel, video_id, title, lang, seconds)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(day, kind, site, channel_id, video_id, lang) DO UPDATE SET
    channel = COALESCE(NULLIF(excluded.channel, ''), watch_log.channel),
    title = COALESCE(NULLIF(excluded.title, ''), watch_log.title),
    seconds = watch_log.seconds + excluded.seconds
`);
const rememberItem = db.prepare('INSERT INTO watch_items_seen (id, at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING');
const pruneItems = db.prepare('DELETE FROM watch_items_seen WHERE at < ?');
const totals = db.prepare(`
  SELECT
    COALESCE(SUM(seconds), 0) AS total,
    COALESCE(SUM(seconds) FILTER (WHERE lang = 'en'), 0) AS en,
    COALESCE(SUM(seconds) FILTER (WHERE day >= ?), 0) AS week,
    COALESCE(SUM(seconds) FILTER (WHERE day >= ? AND lang = 'en'), 0) AS weekEn
  FROM watch_log
  WHERE day <= ? AND lang != 'excluded'
`);
const channels = db.prepare(`
  SELECT channel, lang, SUM(seconds) / 3600.0 AS hours
  FROM watch_log
  WHERE day BETWEEN ? AND ?
  GROUP BY channel, lang
  ORDER BY hours DESC, channel, lang LIMIT 20
`);

const cleanText = (value) => typeof value === 'string' ? value.trim() : '';

// Reading exclusions use DNS label boundaries. A trailing dot names a subdomain label.
function matchesReadingExclusion(site, entry) {
  if (!entry) return false;
  return entry.endsWith('.') ? ('.' + site).includes('.' + entry) : site === entry || site.endsWith('.' + entry);
}

function daysAgo(today, count) {
  const date = new Date(today);
  date.setDate(date.getDate() - count);
  return day(date);
}

router.post('/watch', (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items)) return res.status(400).json({ error: 'items must be an array' });

  const journal = settings.get().journal;
  const exclusions = journal?.excludeChannels;
  const excluded = new Set((Array.isArray(exclusions) ? exclusions : []).map((s) => cleanText(s).toLowerCase()).filter(Boolean));
  const excludeSites = Array.isArray(journal?.excludeSites) ? journal.excludeSites.map((s) => cleanText(s).toLowerCase()) : [];
  const now = new Date();
  const today = day(now);
  const receivedAt = now.toISOString();
  const expireBefore = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  db.exec('BEGIN');
  try {
    pruneItems.run(expireBefore);
    for (const item of items) {
      if (!item || (item.kind !== 'video' && item.kind !== 'reading') || !Number.isFinite(item.seconds)) continue;
      const seconds = Math.max(0, Math.min(900, item.seconds));
      if (!seconds) continue;

      const channelId = cleanText(item.channelId);
      const channel = cleanText(item.channel);
      let lang = cleanText(item.lang).toLowerCase();
      // Only English reading time enters the journal.
      if (item.kind === 'reading') {
        const site = cleanText(item.site).toLowerCase().replace(/\.$/, '');
        if (!site || lang !== 'en' || excludeSites.some((entry) => matchesReadingExclusion(site, entry))) continue;
      } else if (excluded.has(channelId.toLowerCase()) || excluded.has(channel.toLowerCase())) lang = 'excluded';
      if (!/^(?:[a-z]{2}|excluded)$/.test(lang)) lang = 'unknown';
      const date = cleanText(item.day) || today;
      const parsed = new Date(date + 'T12:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) continue;
      const id = cleanText(item.id);
      if (id && !rememberItem.run(id, receivedAt).changes) continue;
      watch.run(date, item.kind, cleanText(item.site), channelId, channel,
        lang === 'en' ? cleanText(item.videoId) : '',
        lang === 'en' ? cleanText(item.title) : '', lang, seconds);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({ ok: true });
});

router.get('/summary', (_req, res) => {
  const now = new Date();
  const today = day(now);
  const weekStart = daysAgo(now, 6);
  const { total, en, week, weekEn } = totals.get(weekStart, weekStart, today);
  res.json({
    totalHours: total / 3600,
    enHours: en / 3600,
    weekHours: week / 3600,
    weekEnHours: weekEn / 3600,
    enShare: total ? en / total : 0,
    weekEnShare: week ? weekEn / week : 0,
    byChannel: channels.all(daysAgo(now, 29), today),
  });
});

module.exports = router;
