You are implementing Task 7b of the Subtitle Tutor v2 rework, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): wrote C[путь вне проекта]
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from earlier tasks / controller rulings
## Wave C context (controller, 2026-12-07)
- Wave C runs on branch rework-v2 as an autonomous cycle. Read the "Wave C rules from the reports" list below — it applies to this task too.
- PRIVACY: never open, copy or print subtitle-tutor/server/data/* (the owner's real DB with viewing history). Tests use temp dirs only. Do not look outside the repo.
**Wave C rules from the reports (apply to Tasks 7b–12):**
- No counter of unreviewed marks anywhere (panel, badge, journal, export, recommendations).
  A mark never becomes a debt (№12, Г4).
- Mark density and hours are never presented as difficulty or progress verdicts (№27, Г5).
- Recommendations and the conversation never mention missed days, pauses or streaks (№18).
- Doubtful recognition is never explained as if it were certain (№22, Г6).


## Code pointers for Task 7b
- Marks today: content.js `videoMark()` (~1027) builds the mark; `makeMark()` (~1085) sends `cs:mark` to background; background.js `enqueueMark()` (~160) adds a `clientId` (crypto.randomUUID) and queues in chrome.storage.session (MARK_QUEUE), `postQueuedMarks()` posts in order to POST /marks (drop on 4xx, retry on network/5xx). content gets back `{ok, clientId}` immediately, NOT the server id.
- Therefore the fill must be keyed by clientId, not by server id: add `PATCH [путь вне проекта]` on the server (server/learning/marks.js; marks table has a UNIQUE client_id). Keep the plan's rules (fill text/prev/next/source only when stored text is empty; alt_text/alt_source settable once). In background, put the patch into the SAME ordered queue (an entry like `{op:'patch', clientId, body}`) so it is always posted after its mark; a patch for an unknown clientId → 404 → dropped (4xx rule). Also accept `PATCH [путь вне проекта]` as the plan says if cheap, but clientId is the path the extension uses.
- DB migrations: server/learning/db.js already has the guarded `PRAGMA table_info(marks)` + `ALTER TABLE ... ADD COLUMN client_id` pattern (~64) — add alt_text / alt_source the same way.
- yt_main.js (MAIN world): `fetchTrack(track)` (~196) is the direct fetch (no player); `fetchThroughPlayer` must NOT be used for this feature. Existing request/reply style: `yt-overlay-request` → `yt-overlay-transcript` (content.js ~729 and ~1190). Add `yt-mark-lines` request → reply message with `{videoId, requestId, cue, prev, next, lang, kind}` or empty. Track choice: English author track first, else English `asr` (auto-captions). Cache one parsed transcript per videoId. Reply empty if the current video changed.
- Neighbour selection: reuse lib/cues.js (`createCueTrack`, `markNeighbours`) — content.js can build a track from the returned lines and pick cue/prev/next itself, so yt_main may simply return the transcript lines; choose whichever keeps logic testable in lib/.
- e2e: e2e/tests/fake-server.js (canned routes; add PATCH [путь вне проекта] and record bodies), e2e/tests/marks.spec.js + helpers.js. video.html is a local page (not YouTube), so for the e2e drive the content-script path with a test hook or a stubbed `yt-mark-lines` reply posted via window.postMessage from the page — pick the least invasive way and explain it. Your sandbox cannot launch Chromium; write the spec completely, the controller runs it.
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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-7b-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
