You are implementing Task 7 of the Subtitle Tutor v2 rework, in the git repo at C:\Users\adm\Desktop\subTutorV2 (branch rework-v2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): wrote C\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-7-brief.md 38 lines
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from earlier tasks / controller rulings
- State after Task 6: overlay + ASR live in content.js (subVideo state, overlay in a closed Shadow DOM host `data-st-subs-overlay`), session owner bg-asr.js (classic, importScripts) over a long-lived port; cue logic in extension/lib/cues.js (createCueTrack, cueIndex, neighbours, mergeCueLines — module.exports guarded). The overlay's current lines (YouTube author captions or ASR) are the text source for marks; extend lib/cues.js for "between lines" neighbour selection.
- Current command handling: background.js ~136 maps 'seek-forward' to seekRel +5 when the panel is closed; when the panel is open background forwards `bg:command` and sidepanel.js onHotkey (~1205, case 'seek-forward' ~1221) seeks. The panel's own in-panel keyboard (sidepanel.js ~1951-1953: Alt+S / Alt+ArrowLeft / Alt+ArrowRight inside the panel document) — make the panel's Alt+ArrowRight also create a mark (same path), keep Alt+ArrowLeft seek-back.
- content.js has an existing in-page Alt-key handler for the panel (`cs:hotkey`, ~450) and the Alt+C / Alt+T handlers from Task 6 — add Alt+Right / Alt+M there consistently (skip inputs/contenteditable, dedupe with the command within 300 ms).
- server.js `/dictionary` (~328) writes vocab.json via vocab.add when save !== false — add the word mark right there (after a successful lookup), keep vocab.add unchanged.
- YouTube meta (channelId, channel, title) is known in content via yt-meta (Task 5/6); the logical video id via extension/lib/video-id.js.
- Server: learning/db.js single db.exec with CREATE TABLE IF NOT EXISTS (watch_log, watch_items_seen already there) — add `marks` the same way; route module pattern like learning/journal.js; in-process tests like server/test/journal.test.js.
- e2e: e2e/tests/fake-server.js — add canned `POST /marks` → {ok:true,id}. For the marks e2e use overlay.spec.js helpers (openVideo, canned stream lines from fake-server streamLines, Alt+C to get lines on screen) then press Alt+M (and Alt+ArrowRight) at a known time. Your sandbox cannot launch Chromium — write the spec completely; the controller runs it.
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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-7-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
