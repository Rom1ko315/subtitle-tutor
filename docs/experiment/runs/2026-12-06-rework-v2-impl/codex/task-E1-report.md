# Task E1 report

Status **DONE_WITH_CONCERNS**

## Requirement checklist

Evidence paths below are relative to `subtitle-tutor/`.

- [x] Reuse the installed `@playwright/test` package with no additional dependencies. `e2e/package.json:10` and `e2e/package-lock.json` are unchanged.
- [x] Set `testDir: 'tests'`, one worker, and a 60-second timeout. `e2e/playwright.config.js:3`
- [x] Provide `launchWithExtension()` with a temporary user-data directory, headless bundled Chromium, and the unpacked extension. Return `context`, `sw`, and `extId` and provide profile cleanup. `e2e/tests/helpers.js:15`
- [x] Serve `e2e/pages/` with Node HTTP on a free loopback port and close the listener during fixture teardown. `e2e/tests/helpers.js:43`, `e2e/tests/helpers.js:64`, `e2e/tests/fake-server.js:3`
- [x] Use an English-language HTML page with a `<video>` element and local WebM/Opus loaded through MediaSource for `mse_tap.js`. `e2e/pages/video.html:2`, `e2e/pages/video.html:8`, `e2e/pages/video.html:19`, `e2e/tests/smoke.spec.js:29`
- [x] Support `?plain=1` using the file as the video's direct source. `e2e/pages/video.html:14`
- [x] Provide the FFmpeg script that creates `en-short.webm` from `server/test/fixtures/en-short.wav` using Opus. `e2e/pages/media/make.js:4`
- [ ] Generate the WebM in the working tree. `node pages/media/make.js` exited with `spawnSync ffmpeg ENOENT`. The sandbox has no accessible FFmpeg on `PATH`.
- [ ] Commit the generated WebM. The controller owns the local commit under the task instructions, and the sandbox's `.git` is read-only.
- [x] Run a fake Subtitle Tutor server with Node HTTP on `127.0.0.1` and record every request's method, path, and JSON body. `e2e/tests/fake-server.js:6`, `e2e/tests/fake-server.js:17`
- [x] Return canned JSON for `/health`. `e2e/tests/fake-server.js:35`
- [x] Return canned JSON for `[путь вне проекта]`. `e2e/tests/fake-server.js:38`
- [x] Return canned JSON for `/marks`. `e2e/tests/fake-server.js:41`
- [x] Return canned JSON for `[путь вне проекта]`, including a response shaped for stream polling. `e2e/tests/fake-server.js:44`, `e2e/tests/fake-server.js:51`
- [x] Return canned JSON for `[путь вне проекта]`. `e2e/tests/fake-server.js:47`
- [x] Reuse the panel's `chrome.storage.local.settings.server` per the controller ruling, with `http://127.0.0.1:8765` as the background fallback. `extension/sidepanel.js:26`, `extension/sidepanel.js:39`, `extension/background.js:28`, `extension/background.js:71`
- [x] Set the fake server URL through `sw.evaluate`. `e2e/tests/helpers.js:83`
- [x] Cover every port on `http://127.0.0.1/*` and `http://localhost/*` in host permissions. `extension/manifest.json:9`
- [x] Write one smoke test that checks worker startup and extension ID `kpamggeaafblehkjokfphbglobgbgbgm`. `e2e/tests/smoke.spec.js:4`
- [x] Check that the video's `currentTime` advances in MediaSource and plain modes and that the MediaSource tap captures the append. `e2e/tests/smoke.spec.js:21`
- [x] Expose `globalThis.__stFlushWatch` and invoke it through `sw.evaluate` in the watch test. `extension/background.js:84`, `e2e/tests/watch.spec.js:23`
- [x] Test about eight seconds of playback and check that recorded `POST [путь вне проекта]` seconds are within ±2 seconds of media time. `e2e/tests/watch.spec.js:19`, `e2e/tests/watch.spec.js:25`
- [x] Pause for five seconds and check that flushed watch seconds stay constant. `e2e/tests/watch.spec.js:40`
- [x] Play with `video.muted = true` and verify that playback advances while flushed watch seconds stay constant. `e2e/tests/watch.spec.js:53`
- [x] Document `cd subtitle-tutor/e2e; npx playwright test` in «Команды». `CLAUDE.md:38`
- [x] Attempt the Playwright acceptance run and report the Chromium launch blocker for the controller. Both specs failed during fixture setup before browser assertions ran.

## Tests

| Working directory | Command | Result |
| --- | --- | --- |
| `subtitle-tutor/e2e` | `node pages/media/make.js` | Exit 1. `spawnSync ffmpeg ENOENT`. |
| `subtitle-tutor/e2e` | `npx.cmd playwright test` | 0 passed, 2 failed during `launchPersistentContext`. Playwright reported the Chromium 1255 executable missing. Direct filesystem access to its cache was denied. |
| `subtitle-tutor/server` | `npm.cmd test \| Select-Object -Last 22` | 43 passed, 0 failed, 0 skipped. |
| `subtitle-tutor/server` | `npm.cmd run test:integration` | 2 passed, 0 failed, 2 skipped. Whisper did not become ready in 60 seconds. |
| `subtitle-tutor/e2e` | `node --check` for `../extension/background.js`, `playwright.config.js`, `pages/media/make.js`, and each of the four `tests/*.js` files | All seven passed. The final watch-spec edit was also verified with `node --check tests/watch.spec.js`. |
| `subtitle-tutor/e2e` | `node -` with an inline Node verification script | Parsed the inline HTML script and manifest, checked the static and fake HTTP endpoints, and verified the worker's configured URL, fallback URL, and queue drain in a Node VM with mocked Chrome APIs. All assertions passed. |
| Repository root | `git diff --check` | Exit 0. |

## Files changed

Ten project files plus this report.

- `subtitle-tutor/CLAUDE.md`
- `subtitle-tutor/extension/background.js`
- `subtitle-tutor/extension/manifest.json`
- `subtitle-tutor/e2e/playwright.config.js`
- `subtitle-tutor/e2e/pages/video.html`
- `subtitle-tutor/e2e/pages/media/make.js`
- `subtitle-tutor/e2e/tests/helpers.js`
- `subtitle-tutor/e2e/tests/fake-server.js`
- `subtitle-tutor/e2e/tests/smoke.spec.js`
- `subtitle-tutor/e2e/tests/watch.spec.js`
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-E1-report.md`

Proposed commit message: `test(extension): add Playwright watch journal harness`

## Controller checks

- From `subtitle-tutor/e2e`, run `node pages/media/make.js` with FFmpeg on `PATH` or with `FFMPEG` set to the executable path. Include the resulting `pages/media/en-short.webm` in the local commit.
- Run `npx playwright test` with access to the bundled Chromium. This verifies playback and fragment capture from the generated WebM and exercises the journal timing, pause, and element mute assertions in the browser.
