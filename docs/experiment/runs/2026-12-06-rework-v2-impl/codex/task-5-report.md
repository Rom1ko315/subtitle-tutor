# Task 5 · Watch-time journal

## Requirement checklist

Paths in the evidence are relative to `subtitle-tutor/`.

- [x] Add `watch_log(day TEXT, kind TEXT, site TEXT, channel_id TEXT, channel TEXT, video_id TEXT, title TEXT, lang TEXT, seconds REAL)` via `CREATE TABLE IF NOT EXISTS`, with primary key `(day, kind, site, channel_id, video_id, lang)`. `server/learning/db.js:47`
- [x] Accept `video` and `reading` kinds and store empty `video_id` and `title` for every non-English language, including `unknown` and `excluded`. `server/learning/journal.js:51`, `server/learning/journal.js:62`
- [x] Keep the old `practice` table and panel `practiceTick` intact. The journal writes to `watch_log` and the test checks that journal writes create no practice rows. `server/learning/db.js:43`, `extension/learning-panel.js:202`, `server/learning/journal.js:8`, `server/test/journal.test.js:60`
- [x] Mount `POST [путь вне проекта]` with `{items:[{kind, site, channelId, channel, videoId, title, lang, seconds, day?}]}` and add seconds on upsert inside one transaction per request. `server/server.js:66`, `server/learning/journal.js:8`, `server/learning/journal.js:41`
- [x] Clamp each item to 0–900 seconds and default omitted `day` to the local YYYY-MM-DD. `server/learning/journal.js:47`, `server/learning/journal.js:52`, `server/learning/journal.js:59`, `server/learning/db.js:56`
- [x] Add `journal.excludeChannels` and store matching channel names and IDs case-insensitively as `excluded`. `server/config.json:10`, `server/learning/journal.js:45`, `server/learning/journal.js:56`
- [x] Classify YouTube `Music` as `excluded` in the extension and preserve the classification on ingestion. `extension/lib/watch.js:28`, `extension/content.js:95`, `server/learning/journal.js:58`
- [x] Return `totalHours`, `enHours`, `weekHours`, `weekEnHours`, `enShare`, `weekEnShare`, and `byChannel` from `GET [путь вне проекта]`. Shares divide English seconds by non-excluded seconds for the matching window. `server/learning/journal.js:16`, `server/learning/journal.js:74`
- [x] Return `byChannel` entries of `{channel, lang, hours}` for the last 30 local dates, ranked by hours and limited to 20. `server/learning/journal.js:25`, `server/learning/journal.js:86`
- [x] Cover upsert accumulation, fractional seconds, both clamps, local date defaults, name and ID exclusions, non-English metadata stripping, and summary arithmetic including the week window with a temporary SQLite DB. `server/test/journal.test.js:10`, `server/test/journal.test.js:51`, `server/test/journal.test.js:63`, `server/test/journal.test.js:82`
- [x] Publish top-frame `yt-meta` with `videoId`, `audioLang`, `channelId`, `channel`, `title`, and `category` from the player response on initial load and `yt-navigate-finish`. Use the existing audio-language helper, with a `null` fallback, and run metadata publishing independently of transcript fetch. `extension/yt_main.js:142`, `extension/yt_main.js:155`, `extension/yt_main.js:244`
- [x] Supply a pure `createWatchAccumulator()` that uses elapsed real seconds, requires playing with audible volume and positive rate, ignores gaps over 5 seconds, and returns and resets seconds on `drain()`. The `visible` input does not affect eligibility. `extension/lib/watch.js:3`, `extension/content.js:109`
- [x] Supply pure `classifyLang(meta, cfg)` for Music and configured exclusions, normalized two-letter audio language, and `unknown` fallback. Load the classic library before the content script and export it for Node. `extension/lib/watch.js:23`, `extension/lib/watch.js:37`, `extension/manifest.json:22`, `extension/sidepanel.js:2005`
- [x] Sample every second with the panel closed, using the frame with the highest-scoring audible main video, and send `{type:'cs:watch', item}` every 30 seconds or on a video change. `extension/content.js:35`, `extension/content.js:72`, `extension/content.js:101`, `extension/content.js:508`
- [x] Use the latest matching top-frame YouTube metadata, or the document hostname and HTML language for other sites. `extension/content.js:88`, `extension/content.js:465`
- [x] Flush on pause, hidden visibility changes, and pagehide. `extension/content.js:206`, `extension/content.js:216`, `extension/content.js:495`
- [x] Drop reports from a muted sender tab and append other items immediately to `chrome.storage.session`. `extension/background.js:39`, `extension/background.js:142`
- [x] Add the `alarms` permission, flush from a one-minute alarm and at 10 queued items, retain pending items on failure, and keep a named `flushWatchQueue` function. `extension/manifest.json:8`, `extension/background.js:45`, `extension/background.js:48`, `extension/background.js:64`
- [x] Render a single localized English-watch summary at the top of «Мой прогресс» and in the footer using `[путь вне проекта]`, with a five-minute refresh. `extension/i18n.js:114`, `extension/i18n.js:231`, `extension/learning-panel.js:211`, `extension/learning-panel.js:226`, `extension/learning-panel.js:265`, `extension/learning-panel.js:339`, `extension/sidepanel.html:69`
- [x] Test pause, mute, zero volume, gaps over 5 seconds, 1.25× wall time, Music, and configured channel exclusions using Node built-ins. `server/test/watch-lib.test.js:6`, `server/test/watch-lib.test.js:27`, `server/test/watch-lib.test.js:39`
- [x] Pass the full unit suite. See the command and counts below.
- [ ] Owner browser acceptance. Verify minute accuracy on a video of known length with the panel closed, no growth during a five-minute pause, and no contribution from Music to the headline totals or shares.

## Verification

| Command | Result |
| --- | --- |
| From `subtitle-tutor/server`, `node --test test/journal.test.js test/watch-lib.test.js` | 10 passed, 0 failed, 0 skipped |
| From `subtitle-tutor/server`, `npm test` | 37 passed, 0 failed, 0 skipped |
| From `subtitle-tutor/server`, `npm run test:integration` | 2 passed, 0 failed, 2 skipped. The server and health check passed. Whisper did not become ready in 60 seconds, so WAV and fragmented AAC recognition skipped. |
| `node --check "subtitle-tutor/$file"` for the nine changed classic/CommonJS scripts, including tests | 9 passed, 0 failed |
| `node --check $tempModule` for temporary copies of `i18n.js`, `learning-panel.js`, and `sidepanel.js` with the `.mjs` extension | 3 passed, 0 failed |
| From the repository root, `node -e "for (const file of ['subtitle-tutor/extension/manifest.json', 'subtitle-tutor/server/config.json']) JSON.parse(require('node:fs').readFileSync(file, 'utf8'))"` | 2 JSON files passed, 0 failed |
| From the repository root, `node -` with a service-worker VM harness via stdin | Passed muted-tab drop, threshold flush, failed request retention, worker restart, alarm dispatch, and concurrent queue append checks |
| From the repository root, `node -` with a two-frame content-script VM harness via stdin | Passed owner selection with the panel closed, pause and pagehide accounting, and flush on hide |
| From the repository root, `git diff --check` | Passed |

## Files changed

16 project files plus this report.

- Extension. `extension/background.js`, `extension/content.js`, `extension/i18n.js`, `extension/learning-panel.js`, `extension/lib/watch.js`, `extension/manifest.json`, `extension/sidepanel.css`, `extension/sidepanel.html`, `extension/sidepanel.js`, `extension/yt_main.js`.
- Server. `server/config.json`, `server/learning/db.js`, `server/learning/journal.js`, `server/server.js`.
- Tests. `server/test/journal.test.js`, `server/test/watch-lib.test.js`.
- Report. `.superpowers/sdd/2026-12-06-rework-v2-impl/task-5-report.md`.

Proposed commit message — `Add a panel-independent watch-time journal`.

## Controller checks and implementation decisions

- In Chrome, also verify YouTube SPA navigation, playback in an embedded frame, the two summary placements and automatic refresh, and delivery after an MV3 worker suspension or a temporary loopback outage. The VM checks emulate messaging and storage.
- The week covers today and the previous six local dates. Excluded playback is omitted from headline hours and shares. The channel breakdown retains excluded rows under `lang: 'excluded'`.
- The accumulator reads the video element's mute state. Chrome's tab-wide mute is checked when the report reaches the worker, so a tab mute and unmute wholly between two reports can leave those seconds in the journal.
- The session queue survives service-worker suspension. A retry can add the same seconds again if SQLite committed the request and its acknowledgement was lost before the worker removed the batch. Chrome clears session storage on browser restart.

## Fix round 1

The fixes below supersede the original snapshot-only mute handling and retry caveats. Evidence paths are relative to `subtitle-tutor/`.

1. **Idempotency.** Content assigns a stable random ID before its first send, and the worker assigns a fallback ID to legacy senders and preserves IDs across batch retries. The server prunes receipts older than 30 days during writes and records each ID in the same SQLite transaction as the journal upsert. Requests without IDs still accumulate on each POST. `extension/content.js:82`, `extension/background.js:46`, `extension/background.js:66`, `server/learning/db.js:52`, `server/learning/journal.js:16`, `server/learning/journal.js:50`, `server/learning/journal.js:69`, `server/test/journal.test.js:67`, `server/test/journal.test.js:75`, `server/test/journal.test.js:82`.
2. **YouTube navigation.** The publisher compares the live player response to the URL video ID before emitting metadata. A stale response keeps polling every 500 ms for up to 10 seconds. An initial response is available as a fallback while the live player has no ID. The decision stays in `publishMeta` because it reads the live DOM player and URL. The Node VM harness exercised a complete stale response after navigation, recovery to the matching ID, and the retry limit on Shorts. `extension/yt_main.js:127`, `extension/yt_main.js:160`, `extension/yt_main.js:179`, `extension/yt_main.js:258`.
3. **Tab mute.** The worker records each mute-state change and its millisecond timestamp in per-tab session storage, and removes that state when the tab closes. Content sends chunks every 15 seconds with `startedAt` and `endedAt` wall-clock timestamps. The worker drops currently muted chunks. For an unmuted tab whose last mute change falls within the chunk, it keeps the proportional duration after that change. `extension/background.js:46`, `extension/background.js:94`, `extension/background.js:199`, `extension/content.js:24`, `extension/content.js:86`, `extension/content.js:135`, `extension/lib/watch.js:36`, `server/test/watch-lib.test.js:50`.
4. **Missing acknowledgements.** Content retains the original timestamped chunk and ID until the worker responds with `ok: true`, then removes it from the in-memory pending map. The next 15-second attempt resends the same item if the previous delivery was rejected or produced no acknowledgement. The worker suppresses a duplicate already in its queue, and SQLite deduplicates items that have already reached the server. `extension/content.js:74`, `extension/content.js:93`, `extension/content.js:532`, `extension/background.js:57`, `server/learning/journal.js:69`.
5. **Zero durations.** The server skips items clamped to zero before creating either a journal row or an ID receipt. `server/learning/journal.js:58`, `server/test/journal.test.js:51`.

### Commands and results

| Command | Final output |
| --- | --- |
| `npm test` from `subtitle-tutor/server` (`node --test "test/*.test.js"`) | 43 tests, 43 passed, 0 failed, 0 skipped |
| `node --check "subtitle-tutor/$file"` for `extension/background.js`, `extension/content.js`, `extension/lib/watch.js`, `extension/yt_main.js`, `server/learning/db.js`, `server/learning/journal.js`, `server/test/journal.test.js`, and `server/test/watch-lib.test.js` | 8 passed, 0 failed |
| `node -` from the repository root with the three Node VM checks supplied via stdin | 3 passed. The YouTube check suppressed stale IDs and bounded retries. The content check verified 15-second timestamps and stable pending items after missing acknowledgements. The worker check verified persistent mute state, prorating, and stable IDs across a failed flush and restart. |

The first VM run advanced its mock clock before a cross-context acknowledgement had settled. Waiting for the event loop between simulated ticks resolved the false failure.

This round changed eight project files plus this report. Browser acceptance is still pending. Pending chunks stay in the page until the first worker acknowledgement, so closing the page during a delivery outage can lose chunks the worker has yet to store. The server's deduplication window is 30 days.
