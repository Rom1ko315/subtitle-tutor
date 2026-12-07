You are implementing Task 5 of the Subtitle Tutor v2 rework, in the git repo at C:\Users\adm\Desktop\subTutorV2 (branch rework-v2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): wrote C\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-5-brief.md 51 lines
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from earlier tasks / controller rulings
- Server: in-process route tests pattern in server/test/quiet.test.js and server/test/local-only.test.js (temp ST_DATA_DIR / ST_LEARNING_DB set before requiring modules; server.js exports {app} and listens only when run directly).
- config.json has `features` flags (Task 3) and `claudeEnabled:false`, `tutorProvider:"lmstudio"` (Task 4). Add the new `journal` block next to them.
- learning/db.js: single db.exec with CREATE TABLE IF NOT EXISTS; add watch_log there the same way. Old `practice` table and learning-panel.js practiceTick stay untouched.
- Extension: content.js currently reports only while the side panel is active (panelActive() heartbeat). Watch accounting must NOT depend on it. Extension pure logic goes to extension/lib/*.js classic scripts (globalThis.ST_<Name> + module.exports guard), listed in manifest content_scripts BEFORE content.js; node tests in server/test/*.test.js require them via relative path ../../extension/lib/...
- MV3 service worker rule from the plan's Global constraints: queue in chrome.storage.session, flush via chrome.alarms (add "alarms" permission), long setInterval/setTimeout in the worker are not allowed.
- A Playwright e2e harness comes in a LATER task (E1); do not create e2e tests now, but keep background flush in a named function so E1 can expose it for tests.
- Server path helper `server/paths.js`: dataDir(), settingsFile(), logsDir(), tunedFile(), tmpDir() — use it for any new data file; never hardcode `__dirname/data`.
- Test helpers: `server/test/helpers/server.js` startServer({env}) → {url, stop(), dataDir} (spawns a full server with temp ST_DATA_DIR, free port; env ST_SKIP_AUTOTUNE=1 supported). Prefer in-process unit tests: set process.env.ST_DATA_DIR / ST_LEARNING_DB to a fresh temp dir BEFORE requiring server modules (learning/db.js opens the DB at require time).
- Unit tests: `cd subtitle-tutor\server; npm test` (= node --test "test/*.test.js"). Integration: `npm run test:integration` (test/integration/*.test.js). New unit test files must be named test/<name>.test.js.
- Your sandbox cannot run the base Python / ffmpeg and .git is read-only; that is expected — the controller re-runs integration tests and commits. Do NOT modify .venv or install runtimes.
- Extension id (stable, manifest "key"): kpamggeaafblehkjokfphbglobgbgbgm; CORS check in server/cors.js.

## How to work
- Implement EVERY numbered/bulleted requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs (use temp dirs in tests).
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.

## Report
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-5-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
