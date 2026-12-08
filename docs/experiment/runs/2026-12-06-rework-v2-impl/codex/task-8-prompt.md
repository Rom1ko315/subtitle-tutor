You are implementing Task 8 of the plan docs/plans/2026-12-06-rework-v2-impl.md, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-8-brief.md
2. In that plan file (docs/plans/2026-12-06-rework-v2-impl.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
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

## How to work
- Implement EVERY requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs, server/tuned.json (use temp dirs in tests).
- Stay inside the repository: do not list or read Desktop, Downloads, [путь вне проекта]
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message (Russian, one line, like the recent ones in git log) in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.
- Do not call other agents or agent CLIs (claude, codex) unless this task text explicitly says so.

## Report
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-8-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
