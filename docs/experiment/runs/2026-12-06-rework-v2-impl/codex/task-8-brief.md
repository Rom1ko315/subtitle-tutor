### Task 8: Pool of noticed items (step 7)

> **2026-12-08: split.** **8a** = server: tables, vocab migration, add/refresh from marks,
> `GET /pool`, in a new `server/learning/pool.js` (Task 9 needs only this). **8b** = `[путь вне проекта]`,
> `extension/lib/pool-match.js`, underline in overlay and panel, «Пул» list in `sidepanel.js`.

Spec: rework plan step 7.

- Table `pool(id INTEGER PRIMARY KEY, term TEXT, term_norm TEXT UNIQUE, context TEXT, source TEXT,
  origin TEXT ('mark'|'dict'|'review'|'vocab'), video_id TEXT, url TEXT, t REAL, mark_id INTEGER,
  added_at TEXT, last_mark_at TEXT, seen INTEGER DEFAULT 0, retired_at TEXT)`;
  table `pool_examples(term_norm, mark_id, video_id, url, t, context, added_at, PRIMARY
  KEY(term_norm, mark_id))` — every own scene where the term was marked (for «two own scenes»,
  Astra №26, Б2). Terms are whole expressions when the meaning lives in the expression
  (*I didn't see that coming*, not *coming*; Astra №10); `context` keeps the line it answered. table `pool_seen(term_norm,
  line_hash, day, PRIMARY KEY(term_norm, line_hash))` to count each encounter once.
- One-time migration of `data/vocab.json` → pool (origin `vocab`), idempotent (a `meta` key/value
  table records `vocab_migrated=1`); vocab.json is NOT modified or deleted.
- New marks with a `term` (word marks, review results) add/refresh the pool item
  (`last_mark_at`=now, `seen`=0, `retired_at`=null).
- `GET /pool?active=1` → `[{id, term}]` for highlighting (cache in background, refresh every
  5 min). `POST [путь вне проекта] {terms:[term_norm], line}` → increments `seen` once per (term, line
  hash); when `seen >= config.pool.retireAfter` (default 8) → `retired_at`=now.
- Highlight: `extension/lib/pool-match.js` (pure, tested): given a line and active terms
  (single words and multi-word phrases, case-insensitive, word boundaries, simple English
  inflection: -s/-es/-ed/-ing/-'s) returns match ranges. Overlay and panel transcript underline
  matches (dotted underline, no colour flash). Old «new for you» underline by CEFR level is
  disabled when `features.levelUnderline` (new flag, default false) is false. Pool highlighting
  itself is behind `features.poolHighlight` (default true) so the owner can switch it off if it
  starts to feel like homework (Г4).
- Panel: «Пул» list (collapsed by default, in «Мой прогресс» or settings area): term, context,
  date, «▶» link to the own scene (url at t − 3 s); no counts of «not yet reviewed», no
  statuses to maintain; nothing intrusive.
- Tests `server/test/pool.test.js` (migration idempotent, vocab.json untouched — compare bytes,
  seen dedupe, retirement threshold, re-mark resets, a second mark of the same term from another
  video adds a second `pool_examples` row) and `server/test/pool-match.test.js` (multi-word
  expressions).

