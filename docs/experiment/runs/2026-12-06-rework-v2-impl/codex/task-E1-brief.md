### Task E1: Playwright harness for the extension

Owner-approved tooling (audit 2026-12-06). Prepares e2e checks for Tasks 5–7.

- `subtitle-tutor/e2e/` already has `package.json` with `@playwright/test` (do not add other deps).
  Add `playwright.config.js` (workers 1, timeout 60 s, testDir `tests`), `tests/helpers.js`:
  `launchWithExtension()` → `{context, sw, extId}` (persistent context in a temp user-data dir,
  `channel:'chromium'`, headless), and a tiny static HTTP server (node `http`) serving
  `e2e/pages/` on a free port for the test.
- `e2e/pages/video.html`: a page with a `<video>` playing a local WebM/Opus file
  `e2e/pages/media/en-short.webm` (generate it from `server/test/fixtures/en-short.wav` with
  ffmpeg in a script `e2e/pages/media/make.js`; commit the small webm) through MediaSource (so
  `mse_tap.js` sees fragments), plus a query flag `?plain=1` for a plain `src=` video.
- `e2e/tests/fake-server.js`: a fake Subtitle Tutor server on 127.0.0.1 (node `http`) that records
  every request (method, path, JSON body) and answers `/health`, `[путь вне проекта]`, `/marks`,
  `[путь вне проекта]`, `[путь вне проекта]` with canned JSON. The extension must be pointed at it: add a
  `chrome.storage.local` key `serverUrl` (default `http://127.0.0.1:8765`) read by background.js
  and the panel for the server base URL; tests set it via `sw.evaluate`.
  Make the manifest host permission cover any 127.0.0.1 port (`http://127.0.0.1/*`) and
  `http://localhost/*`.
- One smoke test `tests/smoke.spec.js`: extension service worker starts; the id equals
  `kpamggeaafblehkjokfphbglobgbgbgm`; video.html plays (currentTime advances).
- `tests/watch.spec.js` (covers Task 5 in a real browser): play video.html ~8 s, force a flush
  (expose `globalThis.__stFlushWatch()` in background.js for tests and call it via `sw.evaluate`) →
  fake server got `POST [путь вне проекта]` with seconds within ±2 s of real playing time; pause 5 s
  → flushed seconds don't grow; `video.muted = true` while playing → not counted.
- Document `cd subtitle-tutor/e2e; npx playwright test` in `subtitle-tutor/CLAUDE.md` «Команды».

Acceptance: `npx playwright test` passes (or, if the sandbox cannot start Chromium, the report says
so explicitly and the controller runs it).

