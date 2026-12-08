'use strict';
// Learner profile storage: server/data/learning.db (SQLite via the built-in node:sqlite).
// One profile per target language ("en" when learning English, "ru" when learning Russian).
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const FILE = process.env.ST_LEARNING_DB || path.join(require('../paths').dataDir(), 'learning.db');
fs.mkdirSync(path.dirname(FILE), { recursive: true });
const db = new DatabaseSync(FILE);

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS profile (
  target TEXT PRIMARY KEY, native TEXT,
  overall REAL, listening REAL, vocabulary REAL, grammar REAL, speaking REAL,
  confidence REAL DEFAULT 0, source TEXT, assessed_at INTEGER,
  interests TEXT DEFAULT '[]', notes TEXT DEFAULT '',
  practice_sec INTEGER DEFAULT 0, practice_at_assess INTEGER DEFAULT 0,
  offers TEXT DEFAULT '{}', version INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT, at INTEGER, kind TEXT,
  overall REAL, listening REAL, vocabulary REAL, grammar REAL, speaking REAL,
  confidence REAL, details TEXT
);
CREATE TABLE IF NOT EXISTS mistakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT, at INTEGER, category TEXT,
  wrong TEXT, correct TEXT, note TEXT, source TEXT, video_id TEXT
);
CREATE INDEX IF NOT EXISTS mistakes_cat ON mistakes(target, category, at);
CREATE TABLE IF NOT EXISTS words (
  target TEXT, word TEXT, status TEXT, level REAL,
  lookups INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, wrong INTEGER DEFAULT 0,
  first_at INTEGER, last_at INTEGER, PRIMARY KEY (target, word)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT, at INTEGER, day TEXT,
  type TEXT, skill TEXT, value REAL, level REAL, meta TEXT
);
CREATE INDEX IF NOT EXISTS events_at ON events(target, at);
CREATE TABLE IF NOT EXISTS practice (
  target TEXT, day TEXT, seconds INTEGER DEFAULT 0, nosubs_seconds INTEGER DEFAULT 0,
  PRIMARY KEY (target, day)
);
CREATE TABLE IF NOT EXISTS watch_log (
  day TEXT, kind TEXT, site TEXT, channel_id TEXT, channel TEXT, video_id TEXT,
  title TEXT, lang TEXT, seconds REAL,
  PRIMARY KEY (day, kind, site, channel_id, video_id, lang)
);
CREATE TABLE IF NOT EXISTS watch_items_seen (id TEXT PRIMARY KEY, at TEXT);
CREATE INDEX IF NOT EXISTS watch_items_seen_at ON watch_items_seen(at);
CREATE TABLE IF NOT EXISTS marks (
  id INTEGER PRIMARY KEY, created_at TEXT, kind TEXT, t REAL, text TEXT,
  prev TEXT, next TEXT, source TEXT, video_id TEXT, channel_id TEXT, channel TEXT,
  title TEXT, url TEXT, lang TEXT, term TEXT, reviewed_at TEXT, review_id INTEGER
);
CREATE TABLE IF NOT EXISTS test_state (target TEXT PRIMARY KEY, state TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, created_at TEXT, mark_ids TEXT, result TEXT, model TEXT, ms INTEGER
);
`);

db.exec('BEGIN IMMEDIATE');
try {
  const markColumns = new Set(db.prepare('PRAGMA table_info(marks)').all().map(({ name }) => name));
  for (const column of ['client_id', 'alt_text', 'alt_source', 'text_lang', 'alt_lang']) {
    if (!markColumns.has(column)) db.exec(`ALTER TABLE marks ADD COLUMN ${column} TEXT`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS marks_client_id ON marks(client_id)');
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

require('./pool').init(db);
require('./progress').init(db); // channel_fit (Task 11)
require('./repeat').init(db); // repeats (Task 12)

const now = () => Date.now();
function day(ts = now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const json = (s, def) => {
  try {
    return s ? JSON.parse(s) : def;
  } catch {
    return def;
  }
};

// ---------------- profile ----------------
function rowToProfile(r) {
  if (!r) return null;
  return { ...r, interests: json(r.interests, []), offers: json(r.offers, {}) };
}

function getProfile(target) {
  return rowToProfile(db.prepare('SELECT * FROM profile WHERE target = ?').get(target));
}

function ensureProfile(target, native) {
  let p = getProfile(target);
  if (!p) {
    db.prepare('INSERT INTO profile (target, native, created_at, updated_at) VALUES (?, ?, ?, ?)').run(target, native || (target === 'en' ? 'ru' : 'en'), now(), now());
    p = getProfile(target);
  }
  return p;
}

const PROFILE_COLS = ['native', 'overall', 'listening', 'vocabulary', 'grammar', 'speaking', 'confidence', 'source', 'assessed_at', 'interests', 'notes', 'practice_sec', 'practice_at_assess', 'offers'];
function updateProfile(target, patch) {
  const cols = [];
  const vals = [];
  for (const k of PROFILE_COLS) {
    if (patch[k] === undefined) continue;
    cols.push(`${k} = ?`);
    vals.push(k === 'interests' || k === 'offers' ? JSON.stringify(patch[k]) : patch[k]);
  }
  if (!cols.length) return getProfile(target);
  // "version" changes only when something the tutor prompt depends on changes (prompt cache stays warm)
  const bump = ['overall', 'listening', 'vocabulary', 'grammar', 'speaking', 'interests', 'notes'].some((k) => patch[k] !== undefined);
  db.prepare(`UPDATE profile SET ${cols.join(', ')}, updated_at = ?${bump ? ', version = version + 1' : ''} WHERE target = ?`).run(...vals, now(), target);
  return getProfile(target);
}

// ---------------- assessments ----------------
function addAssessment(target, a, at = now()) {
  db.prepare('INSERT INTO assessments (target, at, kind, overall, listening, vocabulary, grammar, speaking, confidence, details) VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    target, at, a.kind, a.overall ?? null, a.listening ?? null, a.vocabulary ?? null, a.grammar ?? null, a.speaking ?? null, a.confidence ?? null, JSON.stringify(a.details || {})
  );
}
function assessments(target) {
  return db.prepare('SELECT * FROM assessments WHERE target = ? ORDER BY at').all(target).map((r) => ({ ...r, details: json(r.details, {}) }));
}

// ---------------- mistakes, words, events ----------------
function addMistake(target, m, at = now()) {
  if (!m || !m.wrong) return;
  db.prepare('INSERT INTO mistakes (target, at, category, wrong, correct, note, source, video_id) VALUES (?,?,?,?,?,?,?,?)').run(
    target, at, String(m.category || 'other').toLowerCase().slice(0, 40), String(m.wrong).slice(0, 200), String(m.right || m.correct || '').slice(0, 200), String(m.note || '').slice(0, 200), m.source || '', m.videoId || ''
  );
}
function mistakes(target, { since = 0 } = {}) {
  return db.prepare('SELECT * FROM mistakes WHERE target = ? AND at >= ? ORDER BY at').all(target, since);
}

function touchWord(target, word, patch, at = now()) {
  const w = String(word || '').toLowerCase().trim().slice(0, 60);
  if (!w) return;
  const cur = db.prepare('SELECT * FROM words WHERE target = ? AND word = ?').get(target, w);
  if (!cur) {
    db.prepare('INSERT INTO words (target, word, status, level, lookups, correct, wrong, first_at, last_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
      target, w, patch.status || 'learning', patch.level ?? null, patch.lookups || 0, patch.correct || 0, patch.wrong || 0, at, at
    );
  } else {
    db.prepare('UPDATE words SET status = ?, level = COALESCE(?, level), lookups = lookups + ?, correct = correct + ?, wrong = wrong + ?, last_at = ? WHERE target = ? AND word = ?').run(
      patch.status || cur.status, patch.level ?? null, patch.lookups || 0, patch.correct || 0, patch.wrong || 0, at, target, w
    );
  }
}
function words(target) {
  return db.prepare('SELECT * FROM words WHERE target = ?').all(target);
}
function wordStatus(target) {
  const m = new Map();
  for (const r of db.prepare('SELECT word, status FROM words WHERE target = ?').all(target)) m.set(r.word, r.status);
  return m;
}

function addEvent(target, e, at = now()) {
  db.prepare('INSERT INTO events (target, at, day, type, skill, value, level, meta) VALUES (?,?,?,?,?,?,?,?)').run(
    target, at, day(at), e.type, e.skill || null, e.value ?? null, e.level ?? null, JSON.stringify(e.meta || {})
  );
}
function events(target, { since = 0, type } = {}) {
  const rows = type
    ? db.prepare('SELECT * FROM events WHERE target = ? AND at >= ? AND type = ? ORDER BY at').all(target, since, type)
    : db.prepare('SELECT * FROM events WHERE target = ? AND at >= ? ORDER BY at').all(target, since);
  return rows.map((r) => ({ ...r, meta: json(r.meta, {}) }));
}

function addPractice(target, seconds, { nosubs = false } = {}, at = now()) {
  const s = Math.max(0, Math.min(600, Math.round(seconds)));
  db.prepare('INSERT INTO practice (target, day, seconds, nosubs_seconds) VALUES (?,?,?,?) ON CONFLICT(target, day) DO UPDATE SET seconds = seconds + excluded.seconds, nosubs_seconds = nosubs_seconds + excluded.nosubs_seconds').run(target, day(at), s, nosubs ? s : 0);
  db.prepare('UPDATE profile SET practice_sec = practice_sec + ? WHERE target = ?').run(s, target);
}
function practice(target) {
  return db.prepare('SELECT * FROM practice WHERE target = ? ORDER BY day').all(target);
}

// ---------------- unfinished test ----------------
function saveTest(target, state) {
  if (!state) return db.prepare('DELETE FROM test_state WHERE target = ?').run(target);
  db.prepare('INSERT INTO test_state (target, state, updated_at) VALUES (?,?,?) ON CONFLICT(target) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at').run(target, JSON.stringify(state), now());
}
function loadTest(target) {
  const r = db.prepare('SELECT state FROM test_state WHERE target = ?').get(target);
  return r ? json(r.state, null) : null;
}

module.exports = {
  db, FILE, day, getProfile, ensureProfile, updateProfile, addAssessment, assessments,
  addMistake, mistakes, touchWord, words, wordStatus, addEvent, events, addPractice, practice, saveTest, loadTest,
};
