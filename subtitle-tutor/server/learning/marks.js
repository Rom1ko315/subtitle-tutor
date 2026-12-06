'use strict';

const express = require('express');
const { db } = require('./db');

const router = express.Router();
const kinds = new Set(['video', 'page', 'word']);
const sources = new Set(['youtube', 'asr', 'track', 'dom', 'none']);
const textFields = ['text', 'prev', 'next', 'videoId', 'channelId', 'channel', 'title', 'url', 'lang', 'term'];
const insert = db.prepare(`
  INSERT INTO marks (created_at, kind, t, text, prev, next, source, video_id, channel_id, channel, title, url, lang, term)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const list = db.prepare('SELECT * FROM marks ORDER BY id DESC LIMIT ?');
const unreviewed = db.prepare('SELECT * FROM marks WHERE reviewed_at IS NULL ORDER BY id DESC LIMIT ?');

const validTime = (value) => Number.isFinite(value) && value >= 0;
const clean = (value, limit = 500) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function saveMark(mark) {
  const { lastInsertRowid } = insert.run(
    new Date().toISOString(), mark.kind, validTime(mark.t) ? mark.t : null,
    clean(mark.text), clean(mark.prev), clean(mark.next), sources.has(mark.source) ? mark.source : 'none',
    clean(mark.videoId), clean(mark.channelId), clean(mark.channel), clean(mark.title),
    clean(mark.url, 4096), clean(mark.lang, 32), clean(mark.term, 60),
  );
  return lastInsertRowid;
}

router.post('/', (req, res) => {
  const mark = req.body;
  if (!mark || !kinds.has(mark.kind) ||
      ((mark.kind === 'video' || mark.t != null) && !validTime(mark.t)) ||
      (mark.source != null && !sources.has(mark.source)) ||
      textFields.some((key) => mark[key] != null && typeof mark[key] !== 'string') ||
      (mark.kind === 'word' && !clean(mark.term, 60)) ||
      (mark.kind === 'page' && !clean(mark.text))) {
    return res.status(400).json({ error: 'Invalid mark' });
  }
  res.json({ ok: true, id: saveMark(mark) });
});

router.get('/', (req, res) => {
  const { limit, unreviewed: filter } = req.query;
  if ((limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1)) ||
      (filter !== undefined && filter !== '0' && filter !== '1')) {
    return res.status(400).json({ error: 'Invalid marks filter' });
  }
  const query = filter === '1' ? unreviewed : list;
  res.json({ marks: query.all(limit === undefined ? 50 : Math.min(Number(limit), 200)) });
});

module.exports = { router, saveMark };
