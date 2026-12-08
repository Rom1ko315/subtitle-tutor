# Subtitle Tutor v2 final review fixes

- [x] 1. Panel recovery injects the manifest bundles through the background, including the mark key helper and the YouTube MAIN-world helpers. Evidence `subtitle-tutor/extension/sidepanel.js:2029`, `subtitle-tutor/extension/background.js:164`, `subtitle-tutor/extension/manifest.json:24`, `subtitle-tutor/server/test/injection.test.js:8`, `subtitle-tutor/e2e/tests/marks.spec.js:8`.
- [x] 2. YouTube resolves the active or default audio track first, then ASR caption language, then default audio language metadata. The helper normalizes language tags to two letters. Evidence `subtitle-tutor/extension/manifest.json:38`, `subtitle-tutor/extension/yt_main.js:142`, `subtitle-tutor/extension/lib/yt-lang.js:17`, `subtitle-tutor/server/test/yt-lang.test.js:9`.
- [x] 3. Alt+M and Alt+Right pressed in the top document route to the elected video iframe. Evidence `subtitle-tutor/extension/content.js:453`, `subtitle-tutor/extension/content.js:605`, `subtitle-tutor/extension/content.js:1096`, `subtitle-tutor/e2e/tests/marks.spec.js:44`.
- [x] 4. The dictionary route saves the term and context before calling LM Studio, respects `save: false`, and isolates mark database failures. Evidence `subtitle-tutor/server/server.js:333`, `subtitle-tutor/server/test/marks.test.js:189`, `subtitle-tutor/server/test/marks.test.js:212`.
- [x] 5. The background acknowledges marks after session storage accepts them, retries on enqueue and the existing journal alarm, and keeps the same client ID for each retry. SQLite preserves existing rows and returns the original ID on a duplicate. Evidence `subtitle-tutor/extension/background.js:102`, `subtitle-tutor/extension/background.js:139`, `subtitle-tutor/extension/content.js:1068`, `subtitle-tutor/server/learning/db.js:63`, `subtitle-tutor/server/learning/marks.js:10`, `subtitle-tutor/server/test/marks.test.js:111`, `subtitle-tutor/e2e/tests/marks.spec.js:67`.
- [x] 6. The overlay displays a grey offline dot and a red error dot with accessible labels. Evidence `subtitle-tutor/extension/content.js:769`, `subtitle-tutor/extension/content.js:842`, `subtitle-tutor/extension/content.js:927`, `subtitle-tutor/extension/i18n.js:28`, `subtitle-tutor/extension/i18n.js:148`, `subtitle-tutor/e2e/tests/overlay.spec.js:137`.
- [x] 7. Video discovery caches candidates for five seconds and reacts to a debounced video insertion. One-second ticks resume when the frame has a main video. Evidence `subtitle-tutor/extension/content.js:167`, `subtitle-tutor/extension/content.js:215`, `subtitle-tutor/extension/content.js:1242`.
- [x] 8. Extension runtime messaging carries frame candidates, ownership grants and keys. The background takes sender frame identity from Chrome and targets the elected frame and document in the same tab. DOM shortcuts require trusted events. Evidence `subtitle-tutor/extension/background.js:182`, `subtitle-tutor/extension/content.js:428`, `subtitle-tutor/extension/content.js:1096`, `subtitle-tutor/server/test/frame-owners.test.js:7`, `subtitle-tutor/e2e/tests/overlay.spec.js:115`.
- [x] 9. HTTP middleware checks the raw Host header against the actual socket port before CORS, including on an ephemeral listener. The fake server uses the same Host check. Evidence `subtitle-tutor/server/cors.js:3`, `subtitle-tutor/server/server.js:34`, `subtitle-tutor/server/test/cors.test.js:11`, `subtitle-tutor/server/test/marks.test.js:91`, `subtitle-tutor/e2e/tests/fake-server.js:29`.
- [x] 10. A missing ASR state reply leaves the panel free to update its source UI and schedule injection. Evidence `subtitle-tutor/extension/sidepanel.js:2006`.
- [x] 11. Both locales use the requested neutral wording for `local_busy`. Evidence `subtitle-tutor/extension/i18n.js:15`, `subtitle-tutor/extension/i18n.js:135`.

## Verification

| Command | Output |
| --- | --- |
| `cd subtitle-tutor/server; npm test` | `tests 82, pass 82, fail 0, skipped 0` |
| `node --check` on all changed JavaScript, with temporary `.mjs` copies for the ES modules | `22 files, 0 failures` |
| `git --no-optional-locks diff --check` | Exit 0 |
| `cd subtitle-tutor/e2e; npx --no-install playwright test --list` | `Total: 15 tests in 5 files` |
| `cd subtitle-tutor/e2e; npx playwright test` | Chromium execution pending with the controller |

Pending mark writes survive service worker restarts within the browser session. They use `chrome.storage.session`, which is cleared on browser restart or extension reload. Late MSE injection can observe new buffers as the player appends them.

The frame election still reflects page-controlled video geometry and playback state. YouTube metadata and MSE data still cross the existing same-document MAIN-world bridges. Those bridges carry media data while the cross-frame control path uses Chrome's frame and document targeting. [Chromium messaging implementation](https://github.com/chromium/chromium/blob/main/extensions/browser/api/messaging/message_service.cc)

## Proposed commit message

`Fix Subtitle Tutor v2 final review findings`

## Fix round 2

- [x] 1. HTTP 4xx responses log a warning and remove the rejected mark or watch batch. The flush continues with the next request. Network errors, timeouts and HTTP 5xx keep entries queued for retry. The Playwright regression checks that a mark receiving 400 is followed by a distinct mark receiving 200. Evidence `subtitle-tutor/extension/background.js:57`, `subtitle-tutor/extension/background.js:105`, `subtitle-tutor/extension/background.js:173`, `subtitle-tutor/extension/lib/queue-response.js:2`, `subtitle-tutor/server/test/queue-response.test.js:7`, `subtitle-tutor/e2e/tests/fake-server.js:61`, `subtitle-tutor/e2e/tests/marks.spec.js:94`.
- [x] 2. The mark queue retains the newest 500 entries and logs a warning when it evicts older entries. An in-flight response removes its own client ID even if the limit has already evicted that ID. Evidence `subtitle-tutor/extension/background.js:147`, `subtitle-tutor/extension/background.js:160`, `subtitle-tutor/extension/background.js:173`.
- [x] 3. Late injection skips empty and malformed frame URLs during YouTube frame selection. Evidence `subtitle-tutor/extension/background.js:192`.

| Command | Output |
| --- | --- |
| `cd subtitle-tutor/server; npm test` | `tests 85, pass 85, fail 0, skipped 0` |
| `node --check` on all changed JavaScript | `5 files, 0 failures` |
| `cd subtitle-tutor/e2e; npx --no-install playwright test --list` | `Total: 16 tests in 5 files`. Chromium execution remains with the controller. |
