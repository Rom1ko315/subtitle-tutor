'use strict';

const express = require('express');
const { db } = require('./db');
const pool = require('./pool');
const log = require('../log').logger('marks');

const router = express.Router();
const kinds = new Set(['video', 'page', 'word']);
const sources = new Set(['youtube', 'asr', 'track', 'dom', 'none']);
const altSources = new Set(['youtube', 'youtube-asr']);
const textFields = ['text', 'prev', 'next', 'videoId', 'channelId', 'channel', 'title', 'url', 'lang', 'term'];
const insert = db.prepare(`
  INSERT INTO marks (created_at, kind, t, text, prev, next, source, video_id, channel_id, channel, title, url, lang, term, client_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(client_id) DO NOTHING RETURNING id
`);
const byClientId = db.prepare('SELECT id FROM marks WHERE client_id = ?');
const recentVideoMark = db.prepare(`
  SELECT id, client_id, text FROM marks
  WHERE kind = 'video' AND reviewed_at IS NULL AND video_id = ? AND t IS NOT NULL AND ABS(t - ?) <= ? AND created_at >= ?
  ORDER BY id DESC LIMIT 1
`);
const list = db.prepare('SELECT * FROM marks ORDER BY id DESC LIMIT ?');
const unreviewed = db.prepare('SELECT * FROM marks WHERE reviewed_at IS NULL ORDER BY id DESC LIMIT ?');
const [patchById, patchByClientId] = ['id', 'client_id'].map((column) => db.prepare(`
  UPDATE marks SET
    text = CASE WHEN COALESCE(TRIM(text), '') = '' THEN COALESCE($text, text) ELSE text END,
    prev = CASE WHEN COALESCE(TRIM(text), '') = '' THEN COALESCE($prev, prev) ELSE prev END,
    next = CASE WHEN COALESCE(TRIM(text), '') = '' THEN COALESCE($next, next) ELSE next END,
    source = CASE WHEN COALESCE(TRIM(text), '') = '' THEN COALESCE($source, source) ELSE source END,
    text_lang = CASE WHEN COALESCE(TRIM(text), '') = '' THEN COALESCE($textLang, text_lang) ELSE text_lang END,
    alt_text = COALESCE(alt_text, $altText),
    alt_source = CASE WHEN alt_text IS NULL THEN COALESCE($altSource, alt_source) ELSE alt_source END,
    alt_lang = CASE WHEN alt_text IS NULL THEN COALESCE($altLang, alt_lang) ELSE alt_lang END
  WHERE ${column} = $id
`));

// A repeated video mark (same video, within 1 s of video time, created within 60 s) is not a new row.
const DUPLICATE_DT = 1;
const DUPLICATE_WINDOW_MS = 60_000;
// Client ID of a merged mark -> row ID of the mark it was merged into, so its late-text patch lands there.
// Lives longer than the window: the late text via the player can arrive well after the merge.
const MERGE_ALIAS_MS = 600_000;
const mergedClientIds = new Map();
function forgetOldMerges(now) {
  for (const [key, value] of mergedClientIds) if (now - value.at > MERGE_ALIAS_MS) mergedClientIds.delete(key);
}

const validTime = (value) => Number.isFinite(value) && value >= 0;
const clean = (value, limit = 500) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const validClientId = (value) => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

// Reading marks keep a selected term and a bounded sentence.
kinds.add('reading');
sources.add('selection');
const readingTermLimit = 80;
const readingTextLimit = 400;

// Reading marks bypass saveMark: their own limits, and no pool entry (the review decides what to keep).
function saveReadingMark(mark) {
  const clientId = validClientId(mark.clientId) ? mark.clientId : null;
  const row = insert.get(
    new Date().toISOString(), 'reading', null, clean(mark.text, readingTextLimit), '', '',
    sources.has(mark.source) ? mark.source : 'selection',
    clean(mark.videoId), clean(mark.channelId), clean(mark.channel), clean(mark.title),
    clean(mark.url, 4096), clean(mark.lang, 32), clean(mark.term, readingTermLimit), clientId,
  );
  return (row || byClientId.get(clientId)).id;
}

// Existing mark that a new video mark repeats, or null (word marks are never merged).
function findDuplicate(mark) {
  const clientId = validClientId(mark.clientId) ? mark.clientId : null;
  const videoId = clean(mark.videoId);
  if (mark.kind !== 'video' || !videoId || !validTime(mark.t) || (clientId && byClientId.get(clientId))) return null;
  const now = Date.now();
  const existing = recentVideoMark.get(videoId, mark.t, DUPLICATE_DT, new Date(now - DUPLICATE_WINDOW_MS).toISOString());
  if (!existing) return null;
  if (clientId) mergedClientIds.set(clientId, { to: existing.id, at: now });
  // A blind existing mark takes the repeat's text (the late-text PATCH rules: blank fields only).
  if (!clean(existing.text) && clean(mark.text)) {
    patchById.run({
      $id: existing.id, $text: clean(mark.text), $prev: clean(mark.prev), $next: clean(mark.next),
      $source: sources.has(mark.source) ? mark.source : null, $altText: null, $altSource: null,
      $textLang: clean(mark.lang, 32) || null, $altLang: null,
    });
  }
  return { id: existing.id, ...(existing.client_id ? { clientId: existing.client_id } : {}) };
}

function saveMark(mark) {
  const clientId = validClientId(mark.clientId) ? mark.clientId : null;
  const term = clean(mark.term, 60);
  const context = clean(mark.text);
  const source = sources.has(mark.source) ? mark.source : 'none';
  const videoId = clean(mark.videoId);
  const url = clean(mark.url, 4096);
  const t = validTime(mark.t) ? mark.t : null;
  db.exec('SAVEPOINT save_mark');
  try {
    const row = insert.get(
      new Date().toISOString(), mark.kind, t, context, clean(mark.prev), clean(mark.next), source,
      videoId, clean(mark.channelId), clean(mark.channel), clean(mark.title),
      url, clean(mark.lang, 32), term, clientId,
    );
    if (row && term) {
      const origin = mark.kind === 'word' ? 'dict' : 'mark';
      // A pool failure must never lose or block the mark: isolate it in its own savepoint.
      db.exec('SAVEPOINT pool_part');
      try {
        pool.add({ term, context, source, origin, videoId, url, t, markId: row.id });
        db.exec('RELEASE pool_part');
      } catch (poolError) {
        db.exec('ROLLBACK TO pool_part');
        db.exec('RELEASE pool_part');
        log.warn(`pool.add failed, mark kept (${poolError.code || poolError.message})`);
      }
    }
    const id = (row || byClientId.get(clientId)).id;
    db.exec('RELEASE save_mark');
    return id;
  } catch (error) {
    db.exec('ROLLBACK TO save_mark');
    db.exec('RELEASE save_mark');
    throw error;
  }
}

router.post('/', (req, res) => {
  forgetOldMerges(Date.now());
  const mark = req.body;
  if (!mark || !kinds.has(mark.kind) ||
      ((mark.kind === 'video' || mark.t != null) && !validTime(mark.t)) ||
      (mark.source != null && !sources.has(mark.source)) ||
      (mark.clientId != null && !validClientId(mark.clientId)) ||
      textFields.some((key) => mark[key] != null && typeof mark[key] !== 'string') ||
      (mark.kind === 'word' && !clean(mark.term, 60)) ||
      (mark.kind === 'reading' && (!clean(mark.term, readingTermLimit) || !clean(mark.text, readingTextLimit))) ||
      (mark.kind === 'page' && !clean(mark.text))) {
    return res.status(400).json({ error: 'Invalid mark' });
  }
  res.json({ ok: true, ...(mark.kind === 'reading' ? { id: saveReadingMark(mark) } : findDuplicate(mark) || { id: saveMark(mark) }) });
});

function patchMark(req, res, query, id) {
  const { text, prev, next, source, lang, alt_text: altText, alt_source: altSource } = req.body || {};
  const primary = text !== undefined || prev !== undefined || next !== undefined || source !== undefined;
  const alternate = altText !== undefined || altSource !== undefined;
  if ((!primary && !alternate) ||
      (lang !== undefined && (typeof lang !== 'string' || lang.length > 32 || !/^[a-z]{2,8}(?:[-_][a-z0-9]{1,8})*$/i.test(lang))) ||
      (primary && (!clean(text) || [prev, next].some((value) => value !== undefined && typeof value !== 'string') ||
        (source !== undefined && source !== 'youtube-late'))) ||
      (alternate && (!clean(altText) || !altSources.has(altSource)))) {
    return res.status(400).json({ error: 'Invalid mark patch' });
  }
  const { changes } = query.run({
    $id: id, $text: primary ? clean(text) : null,
    $prev: prev === undefined ? null : clean(prev), $next: next === undefined ? null : clean(next),
    $source: source ?? null, $altText: alternate ? clean(altText) : null, $altSource: altSource ?? null,
    $textLang: primary ? lang ?? null : null, $altLang: alternate ? lang ?? null : null,
  });
  if (!changes) return res.status(404).json({ error: 'Mark not found' });
  res.json({ ok: true });
}

router.patch('/client/:clientId', (req, res) => {
  const { clientId } = req.params;
  if (!validClientId(clientId)) return res.status(400).json({ error: 'Invalid mark ID' });
  const merged = mergedClientIds.get(clientId);
  if (merged && Date.now() - merged.at <= MERGE_ALIAS_MS) return patchMark(req, res, patchById, merged.to);
  return patchMark(req, res, patchByClientId, clientId);
});

router.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid mark ID' });
  }
  return patchMark(req, res, patchById, id);
});

router.get('/', (req, res) => {
  const { limit, unreviewed: filter } = req.query;
  if ((limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1)) ||
      (filter !== undefined && filter !== '0' && filter !== '1')) {
    return res.status(400).json({ error: 'Invalid marks filter' });
  }
  const query = filter === '1' ? unreviewed : list;
  const rows = query.all(limit === undefined ? 50 : Math.min(Number(limit), 200));
  res.json({ marks: rows.map(({ client_id, ...row }) => row) });
});

module.exports = { router, saveMark };
