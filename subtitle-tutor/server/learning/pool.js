'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('../paths');
const log = require('../log').logger('pool');

const retireAfter = require('../settings').get().pool?.retireAfter ?? 8;

const wrappers = [['«', '»'], ['"', '"'], ["'", "'"], ['(', ')'], ['[', ']']];
const closers = new Set(['»', '"', ')', ']']);

// Strip trailing punctuation but keep closing brackets/quotes and a word-final apostrophe.
function stripTail(text) {
  let end = text.length;
  while (end > 0) {
    const ch = text[end - 1];
    if (!/[\p{P}\s]/u.test(ch) || closers.has(ch)) break;
    if (ch === "'" && /\p{L}/u.test(text[end - 2] ?? '')) break;
    end--;
  }
  return text.slice(0, end).trimEnd();
}

// True when the whole text is one matching pair whose inner text has no unmatched wrapper characters.
function unwrap(text) {
  for (const [open, close] of wrappers) {
    if (text.length < 2 || !text.startsWith(open) || !text.endsWith(close)) continue;
    const inner = text.slice(1, -1);
    if (open === close) {
      if (inner.includes(open)) continue;
    } else {
      let depth = 0;
      for (const ch of inner) {
        if (ch === open) depth++;
        else if (ch === close && --depth < 0) break;
      }
      if (depth !== 0) continue;
    }
    return inner.trim();
  }
  return text;
}

function termNorm(term) {
  let norm = term.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ')
    .replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
  norm = stripTail(norm);
  const inner = unwrap(norm);
  if (inner !== norm) norm = stripTail(inner);
  return norm.replace(/ё/gu, 'е');
}

// Only a missing or syntactically broken file counts as "no legacy data"; other errors propagate (retry next start).
function readVocab(readFile) {
  let items;
  try {
    items = JSON.parse(readFile(path.join(dataDir(), 'vocab.json'), 'utf8').replace(/^﻿/u, ''));
  } catch (error) {
    if (error?.code === 'ENOENT' || error instanceof SyntaxError) {
      log.warn(`Could not read vocab.json (${error.code || error.name}); importing 0 items`);
      return [];
    }
    throw error;
  }
  if (!Array.isArray(items)) {
    log.warn('Invalid vocab.json format; importing 0 items');
    return [];
  }
  return items;
}

function vocabDate(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function migrateVocab(db, readFile) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const key = 'vocab_migrated';
    const migrated = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    if (String(migrated?.value) !== '1') {
      const now = new Date().toISOString();
      const all = readVocab(readFile);
      const usable = all.filter((item) => typeof item?.word === 'string' && termNorm(item.word));
      const items = usable.map((item) => {
        const addedAt = vocabDate(item.addedAt);
        const lastMarkAt = vocabDate(item.lastAt) ?? addedAt ?? now;
        return { ...item, addedAt: addedAt ?? lastMarkAt, lastMarkAt };
      }).sort((a, b) => b.lastMarkAt.localeCompare(a.lastMarkAt));
      const insert = db.prepare(`
        INSERT INTO pool (term, term_norm, context, origin, video_id, added_at, last_mark_at)
        VALUES (?, ?, ?, 'vocab', ?, ?, ?)
        ON CONFLICT(term_norm) DO NOTHING
      `);
      let inserted = 0;
      for (const item of items) {
        const norm = termNorm(item.word);
        if (!norm) continue;
        inserted += Number(insert.run(item.word.trim(), norm, typeof item.context === 'string' ? item.context : null,
          typeof item.videoId === 'string' ? item.videoId : null, item.addedAt, item.lastMarkAt).changes);
      }
      if (all.length) {
        log.info(`pool: импортировано ${inserted} из ${all.length} слов из vocab.json ` +
          `(пропущено ${all.length - usable.length}, повторов ${usable.length - inserted})`);
      }
      db.prepare(`
        INSERT INTO meta (key, value) VALUES (?, '1')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(key);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function init(db, { readFile = fs.readFileSync } = {}) {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pool (
        id INTEGER PRIMARY KEY, term TEXT, term_norm TEXT UNIQUE, context TEXT, source TEXT,
        origin TEXT CHECK (origin IN ('mark', 'dict', 'review', 'vocab')),
        video_id TEXT, url TEXT, t REAL, mark_id INTEGER,
        added_at TEXT, last_mark_at TEXT, seen INTEGER DEFAULT 0, retired_at TEXT
      );
      CREATE TABLE IF NOT EXISTS pool_examples (
        term_norm TEXT, mark_id INTEGER, video_id TEXT, url TEXT, t REAL, context TEXT,
        added_at TEXT, PRIMARY KEY (term_norm, mark_id)
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS pool_seen (
        term_norm TEXT, line_hash TEXT, day TEXT, PRIMARY KEY (term_norm, line_hash)
      );
    `);
    migrateVocab(db, readFile);
  } catch (error) {
    log.warn(`Could not initialize pool (${error.code || error.name})`);
  }
}

function add({ term, context = null, source = null, origin = 'mark', videoId = null, url = null, t = null, markId = null }) {
  const norm = termNorm(term);
  if (!norm) return;
  const { db } = require('./db');
  const now = new Date().toISOString();
  db.exec('SAVEPOINT add_pool_item');
  try {
    db.prepare(`
      INSERT INTO pool (term, term_norm, context, source, origin, video_id, url, t, mark_id, added_at, last_mark_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(term_norm) DO UPDATE SET
        term = excluded.term, context = excluded.context, source = excluded.source, origin = excluded.origin,
        video_id = excluded.video_id, url = excluded.url, t = excluded.t, mark_id = excluded.mark_id,
        last_mark_at = excluded.last_mark_at, seen = 0, retired_at = NULL
    `).run(term.trim(), norm, context, source, origin, videoId, url, t, markId, now, now);
    // A re-mark is a clean restart: earlier encounters are forgotten.
    db.prepare('DELETE FROM pool_seen WHERE term_norm = ?').run(norm);
    if (markId != null) {
      db.prepare(`
        INSERT INTO pool_examples (term_norm, mark_id, video_id, url, t, context, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(term_norm, mark_id) DO NOTHING
      `).run(norm, markId, videoId, url, t, context, now);
    }
    db.exec('RELEASE add_pool_item');
  } catch (error) {
    db.exec('ROLLBACK TO add_pool_item');
    db.exec('RELEASE add_pool_item');
    throw error;
  }
}

// One more own scene for a term, without touching the pool item itself.
function addExample({ term, context = null, videoId = null, url = null, t = null, markId }) {
  const norm = termNorm(term);
  if (!norm || markId == null) return;
  const { db } = require('./db');
  db.prepare(`
    INSERT INTO pool_examples (term_norm, mark_id, video_id, url, t, context, added_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(term_norm, mark_id) DO NOTHING
  `).run(norm, markId, videoId, url, t, context, new Date().toISOString());
}

function previousExample(term, excludeVideoId) {
  const { db } = require('./db');
  const row = db.prepare(`
    SELECT e.context, m.title, e.url, e.t
    FROM pool_examples e LEFT JOIN marks m ON m.id = e.mark_id
    WHERE e.term_norm = ? AND e.video_id <> '' AND e.video_id <> ?
    ORDER BY e.added_at DESC, e.rowid DESC LIMIT 1
  `).get(termNorm(term), excludeVideoId ?? '');
  if (!row) return null;
  const { context, title, url, t } = row;
  return title ? { context, title, url, t } : { context, url, t };
}

function counts() {
  const { db } = require('./db');
  const { active, total } = db.prepare('SELECT COUNT(*) - COUNT(retired_at) AS active, COUNT(*) AS total FROM pool').get();
  return { active, total, retired: total - active };
}

// Highlighted terms: not retired, and not old vocab.json words (they come back with a new lookup).
const ACTIVE = "retired_at IS NULL AND origin IS NOT 'vocab'";

function list(active, limit = 500) {
  const { db } = require('./db');
  return active
    ? db.prepare(`SELECT id, term FROM pool WHERE ${ACTIVE} ORDER BY last_mark_at DESC, id DESC LIMIT 2000`).all()
    : db.prepare('SELECT * FROM pool ORDER BY last_mark_at DESC, id DESC LIMIT ?').all(limit);
}

// Letters and digits only: a line re-punctuated by cleanup or a later overlay revision is the same encounter.
function lineHash(line) {
  const text = line.normalize('NFC').toLowerCase().replace(/ё/gu, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
  return crypto.createHash('sha1').update(text).digest('hex');
}

const SEEN_PER_DAY = 2; // one video cannot retire a term

// entries: [{terms, line}]. An active term counts once per line and at most SEEN_PER_DAY times a day;
// at retireAfter it retires.
function seen(entries) {
  const { db, day } = require('./db');
  const active = db.prepare(`SELECT 1 FROM pool WHERE term_norm = ? AND ${ACTIVE}`);
  const todayCount = db.prepare('SELECT COUNT(*) AS n FROM pool_seen WHERE term_norm = ? AND day = ?');
  const remember = db.prepare(`
    INSERT INTO pool_seen (term_norm, line_hash, day) VALUES (?, ?, ?)
    ON CONFLICT(term_norm, line_hash) DO NOTHING
  `);
  const count = db.prepare(`
    UPDATE pool SET seen = seen + 1,
      retired_at = CASE WHEN seen + 1 >= ? THEN ? ELSE retired_at END
    WHERE term_norm = ? AND retired_at IS NULL
  `);
  const today = day();
  const now = new Date().toISOString();
  let counted = 0;
  db.exec('SAVEPOINT pool_seen');
  try {
    for (const { terms, line } of entries) {
      const hash = lineHash(line);
      for (const norm of new Set(terms.map(termNorm))) {
        if (!norm || !active.get(norm) || todayCount.get(norm, today).n >= SEEN_PER_DAY) continue;
        if (!remember.run(norm, hash, today).changes) continue;
        count.run(retireAfter, now, norm);
        counted++;
      }
    }
    db.exec('RELEASE pool_seen');
  } catch (error) {
    db.exec('ROLLBACK TO pool_seen');
    db.exec('RELEASE pool_seen');
    throw error;
  }
  return counted;
}

module.exports = { init, termNorm, add, addExample, previousExample, counts, list, seen, retireAfter };
