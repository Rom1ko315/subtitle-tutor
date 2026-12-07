You are implementing Task 6 of the Subtitle Tutor v2 rework, in the git repo at C:\Users\adm\Desktop\subTutorV2 (branch rework-v2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): wrote C\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-6-brief.md 57 lines
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from earlier tasks / controller rulings
- background.js is a CLASSIC service worker using `importScripts('lib/watch.js')`. Keep it classic: put the ASR session logic in `extension/bg-asr.js` loaded via importScripts (and pure logic in `extension/lib/asr-queue.js`, `extension/lib/cues.js` as classic libs with module.exports guards). Do NOT switch the manifest background to "type":"module" (the brief allowed it only if needed; it is not needed).
- Existing watch-journal code in background.js/content.js (Task 5) and the e2e harness (E1) must keep working. Server base URL in background: `chrome.storage.local.get('settings').settings.server` fallback http://127.0.0.1:8765 (see postWatchBatches) — reuse a shared helper for /stream/* and /translate/lines calls.
- content.js currently gates many things on `panelActive()` (lines ~140, 255, 267, 360, 450, 495, 511, 542). In particular: MSE fragments from mse_tap.js are dropped unless panelActive (line ~511), and mse_tap.js only forwards after `window.postMessage({__stMse:'on'})` (sent today when the panel asks via `panel:mse`). yt-transcript messages are dropped unless panelActive (line ~495). Change only what the overlay/bg-ASR needs; keep panel behaviour working.
- There is an existing in-page Alt-key handler at content.js ~450 (`cs:hotkey`, only while the panel is active). Alt+C / Alt+T must work with the panel closed and must not break that handler.
- Check in yt_main.js whether the YouTube transcript is fetched automatically or only on `yt-refetch`; the overlay needs English non-asr author captions without the panel — request them from content when needed.
- e2e: subtitle-tutor/e2e (Playwright). fake server: e2e/tests/fake-server.js — extend it with canned `/stream/push` (ok), `/stream/tick` (returns canned lines relative to the 24 s looping test audio, e.g. [{start:1,end:3.5,text:"The quick brown fox jumps over the lazy dog."},{start:4,end:6,text:"We are testing the speech recognizer today."}] and status/ahead fields like the real server — read server/stream-asr.js tick response shape) and `/stream/stop`. Test page e2e/pages/video.html plays e2e/pages/media/en-short.webm through MediaSource (Opus), so mse_tap.js sees fragments. Your sandbox probably cannot launch Chromium: write the overlay e2e test completely; the controller runs it.
- Panel's existing stream ASR lives in sidepanel.js: startStreamAsr ~465, stopStreamAsr ~477, pushMse ~485, streamTick ~495, onStreamLines ~533; transcript store `trStore(videoId).asr`; `highlightPane` rule [start−0.1, end+0.25].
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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-6-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
