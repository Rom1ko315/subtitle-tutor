You are implementing Task E1 of the Subtitle Tutor v2 rework, in the git repo at C:\Users\adm\Desktop\subTutorV2 (branch rework-v2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): wrote C\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-E1-brief.md 31 lines
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from earlier tasks / controller rulings
- The panel already stores the server URL in chrome.storage.local key `settings` → `settings.server` (sidepanel.js DEFAULTS.server = 'http://127.0.0.1:8765'). REUSE that instead of a new `serverUrl` key: background.js must read `settings.server` (fallback http://127.0.0.1:8765) instead of the hardcoded URL in postWatchBatches (background.js:70). Other files (assess.js, player.js, tabasr.js) keep their defaults; do not refactor them.
- background.js already has `flushWatchQueue()` (line ~82) and `postWatchBatches()`; expose `globalThis.__stFlushWatch = flushWatchQueue` (harmless in prod) for e2e.
- Watch protocol (Task 5): content.js sends `{type:'cs:watch', item}` every 15 s and on pause/visibilitychange/pagehide; items carry id, startedAt, endedAt, seconds, kind, site, channel, lang...; background queues them in chrome.storage.session and POSTs `{items:[...]}` to `/journal/watch`. On a non-YouTube page lang = `<html lang>` 2-letter or 'unknown' — set `<html lang="en">` on the test pages.
- The muted-TAB check uses chrome.tabs mutedInfo; `video.muted=true` is the element-level mute handled in content (lib/watch.js tick).
- Playwright is installed in subtitle-tutor/e2e (node_modules present, @playwright/test 1.65.2, bundled Chromium chromium-1255 in %LOCALAPPDATA%\ms-playwright). Controller verified: launchPersistentContext('', {channel:'chromium', headless:true, args:['--disable-extensions-except=<ext>','--load-extension=<ext>']}) loads the extension; service worker URL chrome-extension://kpamggeaafblehkjokfphbglobgbgbgm/background.js. Bundled Chromium has no AAC/H.264 → WebM/Opus media.
- ffmpeg: you may not be able to run it in your sandbox. If so, write make.js anyway and say so; the controller will run it and commit the webm. Likewise if Chromium cannot start in the sandbox, write the tests fully and report that the controller must run them — do not leave tests as stubs.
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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-E1-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
