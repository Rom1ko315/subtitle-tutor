## Wave C, stream 1: Task 8a (server part of Task 8), branch `wave-c`, after 7b is committed

Read the Wave C section of docs/plans/2026-12-06-rework-v2-impl.md INCLUDING both «Overrides of 2026-12-08» blocks, then Task 8 and its «2026-12-08: split» note. Implement ONLY 8a now; 8b (pool-match, underline, [путь вне проекта], «Пул» list) is a later task — do not start it.

8a scope:
- New module `server/learning/pool.js` that creates its own tables (`pool`, `pool_examples`, and a `meta` key/value table if none exists) with `CREATE TABLE IF NOT EXISTS`, in the same DB as marks (`learning/db.js` connection). Do not put pool DDL into db.js's existing block; call the module's init from where db is initialised (one line).
- One-time, idempotent migration of `data/vocab.json` → pool (`origin: 'vocab'`), recorded in `meta` (`vocab_migrated=1`). vocab.json is never modified, moved or deleted — test compares bytes before/after. A missing or broken vocab.json → migration recorded as done with 0 items, a warning logged, no crash.
- Add/refresh: every mark saved with a non-empty `term` (word marks from the dictionary, later review results) calls `pool.add({term, context, source, origin, videoId, url, t, markId})`: insert or refresh (`last_mark_at`=now, `seen`=0, `retired_at`=null) and add a `pool_examples` row per (term_norm, mark_id). `term_norm` = lowercase, trimmed, collapsed spaces, curly quotes → straight, trailing punctuation stripped.
- `GET /pool?active=1` → `[{id, term}]` (active = `retired_at IS NULL`); without `active` → full rows for a later list (limit 500, newest first).
- Exported API for Task 9 (no route needed): `pool.add(...)`, `pool.previousExample(termNorm, excludeVideoId) → {context, title?, url, t} | null` (the newest example from ANOTHER video), `pool.counts() → {active, total}`.
- Config: `pool.retireAfter` (default 8) is read but used only by 8b; add it to config.json now so 8b needs no config change.
- Tests `server/test/pool.test.js` with temp dirs/DB: migration idempotent (run twice → same rows), vocab.json byte-identical, re-mark resets seen/retired, a second mark of the same term from another video adds a second pool_examples row and previousExample returns the other video, term_norm normalisation (EN and RU terms), GET /pool active filter.
- The owner's real data: on the owner's next server start the migration runs on the real learning.db and vocab.json. It must be non-destructive and must not fail the server start on any error (catch, log, continue).
Run npm test. The controller tags `c-8a`.
