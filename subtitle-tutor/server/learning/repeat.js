'use strict';

// Repeats (Task 12): re-watch an old video and compare mark counts. Plain numbers, no verdicts.
// Table repeats(video_id, first_marks, repeat_marks, day, kind); start_mark_id is the cut for «marks after start».

const express = require('express');

const DAY_MS = 86_400_000;
const SESSION_MS = 6 * 3_600_000;
const KINDS = new Set(['repeat', 'control']);
const router = express.Router();
const plural = new Intl.PluralRules('ru');
const MARK_FORMS = { one: 'метка', few: 'метки', many: 'меток', other: 'меток' };
const marksWord = (n) => `${n} ${MARK_FORMS[plural.select(n)]}`;

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repeats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT, first_marks INTEGER, repeat_marks INTEGER DEFAULT 0,
      day TEXT, kind TEXT DEFAULT 'repeat', start_mark_id INTEGER DEFAULT 0
    );
  `);
  if (!db.prepare('PRAGMA table_info(repeats)').all().some(({ name }) => name === 'started_at')) {
    db.exec('ALTER TABLE repeats ADD COLUMN started_at TEXT');
  }
}

const store = () => require('./db');
const cleanId = (value) => (typeof value === 'string' ? value.trim().slice(0, 64) : '');

// Videos with video marks created more than 7 days ago.
function candidates(now = Date.now()) {
  const cut = new Date(now - 7 * DAY_MS).toISOString();
  return store().db.prepare(`
    SELECT video_id AS videoId, COUNT(*) AS marks, MIN(t) AS firstT, MAX(id) AS lastId
    FROM marks WHERE kind = 'video' AND t IS NOT NULL AND TRIM(COALESCE(video_id, '')) <> '' AND created_at < ?
    GROUP BY video_id ORDER BY MAX(created_at) DESC
  `).all(cut).map(({ videoId, marks, firstT, lastId }) => {
    const last = store().db.prepare('SELECT title, url FROM marks WHERE id = ?').get(lastId);
    return { videoId, title: last.title || '', url: last.url || '', firstT, marks };
  });
}

function start(videoId, kind = 'repeat') {
  const repeatKind = KINDS.has(kind) ? kind : 'repeat';
  const id = cleanId(videoId);
  const { db, day } = store();
  const { n, last } = db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS last FROM marks WHERE kind = 'video' AND video_id = ?").get(id);
  if (!id || !n) return null;
  // A second start on the same day is the same repeat; first_marks is fixed by the FIRST start of the video.
  const same = db.prepare('SELECT first_marks FROM repeats WHERE video_id = ? AND day = ? AND kind = ?').get(id, day(), repeatKind);
  if (same) return { videoId: id, firstMarks: same.first_marks };
  const first = db.prepare('SELECT first_marks FROM repeats WHERE video_id = ? ORDER BY id LIMIT 1').get(id);
  const firstMarks = first ? first.first_marks : n;
  db.prepare('INSERT INTO repeats (video_id, first_marks, repeat_marks, day, kind, start_mark_id, started_at) VALUES (?, ?, 0, ?, ?, ?, ?)')
    .run(id, firstMarks, day(), repeatKind, last, new Date().toISOString());
  return { videoId: id, firstMarks };
}

// Recounts the marks made after each start, stores the number and returns the journal lines (newest first):
// «<newest title of the video>: было N меток → стало M», or «повтор: …» when the video has no title.
function journal(limit = 20) {
  const { db } = store();
  // The session: marks after this start and before the earliest of the next start of the same video and start + 6 hours.
  const count = db.prepare("SELECT COUNT(*) AS n FROM marks WHERE kind = 'video' AND video_id = ? AND id > ? AND id <= ? AND created_at < ?");
  const nextStart = db.prepare('SELECT start_mark_id FROM repeats WHERE video_id = ? AND id > ? ORDER BY id LIMIT 1');
  const titleOf = db.prepare("SELECT title FROM marks WHERE video_id = ? AND TRIM(COALESCE(title, '')) <> '' ORDER BY id DESC LIMIT 1");
  const save = db.prepare('UPDATE repeats SET repeat_marks = ? WHERE id = ?');
  return db.prepare('SELECT * FROM repeats ORDER BY id DESC LIMIT ?').all(limit).map((row) => {
    const next = nextStart.get(row.video_id, row.id);
    const endTime = row.started_at ? new Date(Date.parse(row.started_at) + SESSION_MS).toISOString() : '9999';
    const { n } = count.get(row.video_id, row.start_mark_id, next ? next.start_mark_id : Number.MAX_SAFE_INTEGER, endTime);
    if (n !== row.repeat_marks) save.run(n, row.id);
    const title = String(titleOf.get(row.video_id)?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return `${title || 'повтор'}: было ${marksWord(row.first_marks)} → стало ${marksWord(n)}`;
  });
}

// No control scene in the last 30 days: boolean only, for the review's recommendation context.
function controlSceneDue(now = Date.now()) {
  const { db, day } = store();
  return !db.prepare("SELECT 1 FROM repeats WHERE kind = 'control' AND day > ?").get(day(now - 30 * DAY_MS));
}

router.get('/candidates', (req, res) => res.json({ candidates: candidates() }));
router.get('/journal', (req, res) => res.json({ lines: journal() }));
router.post('/start', (req, res) => {
  const b = req.body || {};
  if (!cleanId(b.videoId)) return res.status(400).json({ error: 'videoId' });
  const started = start(b.videoId, b.kind);
  if (!started) return res.status(404).json({ error: 'no_marks' });
  res.json({ ok: true, ...started });
});

module.exports = { init, router, candidates, start, journal, controlSceneDue };
