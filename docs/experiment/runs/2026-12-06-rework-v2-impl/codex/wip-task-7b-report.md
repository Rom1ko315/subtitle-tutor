# Task 7b report

Status **DONE_WITH_CONCERNS**. Fifteen project files changed, plus this report. Changes are in the working tree on `rework-v2`.

## Requirement checklist

- [x] Add `alt_text TEXT` and `alt_source TEXT` with guarded, non-destructive migration. `subtitle-tutor/server/learning/db.js:62`, `subtitle-tutor/server/test/marks.test.js:111`.
- [x] Accept `PATCH [путь вне проекта]` and `PATCH [путь вне проекта]`. `subtitle-tutor/server/learning/marks.js:78`.
- [x] Fill `text`, `prev`, `next` and `source` only when stored text is empty. The SQL applies the condition atomically, including for legacy null text. `subtitle-tutor/server/learning/marks.js:19`, `subtitle-tutor/server/test/marks.test.js:151`, `subtitle-tutor/server/test/marks.test.js:177`.
- [x] Set `alt_text` and `alt_source` together once, including on an existing non-empty ASR mark. `subtitle-tutor/server/learning/marks.js:25`, `subtitle-tutor/server/test/marks.test.js:163`.
- [x] Route `yt-mark-lines {videoId, t, requestId}` in MAIN and reply with the matching IDs, cue, neighbouring text, language and track kind when available. `subtitle-tutor/extension/yt_main.js:304`, `subtitle-tutor/extension/yt_main.js:331`.
- [x] Prefer English author captions, otherwise use English `asr`. Read the chosen track through direct `fetchTrack` only. `subtitle-tutor/extension/yt_main.js:292`, `subtitle-tutor/server/test/yt-overlay.test.js:84`.
- [x] Cache one parsed transcript per video ID in the page and share the in-flight fetch for simultaneous marks. `subtitle-tutor/extension/yt_main.js:12`, `subtitle-tutor/extension/yt_main.js:310`, `subtitle-tutor/server/test/yt-overlay.test.js:84`.
- [x] Reply empty for missing English captions, a blocked timedtext response, a gap at the mark, or changed video. `subtitle-tutor/extension/yt_main.js:292`, `subtitle-tutor/extension/yt_main.js:304`, `subtitle-tutor/server/test/yt-overlay.test.js:106`, `subtitle-tutor/server/test/yt-overlay.test.js:126`.
- [x] After a successful YouTube video mark with `source: 'none'`, request the cue and queue `text`, `prev` and `next` with `source: 'youtube-late'`. `subtitle-tutor/extension/content.js:1104`, `subtitle-tutor/extension/content.js:1122`.
- [x] After a successful YouTube video mark with `source: 'asr'`, add an alternate only when the cue differs, with `alt_source: 'youtube'` for author captions or `'youtube-asr'` for auto-captions. Comparison normalizes whitespace. `subtitle-tutor/extension/content.js:1113`, `subtitle-tutor/extension/content.js:1122`.
- [x] Run caption enrichment silently after ordinary mark acceptance, with one lookup per mark and a bounded response wait. Missing or failed caption lookup leaves the mark with its original timestamp and URL. `subtitle-tutor/extension/content.js:1085`, `subtitle-tutor/extension/content.js:1122`.
- [x] Deliver the PATCH by client ID through the same ordered session queue as the POST. Keep the existing transport policy for network/5xx and discard 4xx responses, including an unknown client ID. A patch at queue capacity is skipped to preserve the original queued mark. `subtitle-tutor/extension/background.js:57`, `subtitle-tutor/extension/background.js:173`, `subtitle-tutor/extension/background.js:184`, `subtitle-tutor/server/learning/marks.js:74`.
- [x] Keep Whisper re-recognition on reopen outside this change. The enrichment path goes from mark acceptance to the MAIN timedtext lookup. `subtitle-tutor/extension/content.js:1104`, `subtitle-tutor/extension/yt_main.js:292`.
- [x] Provide a pure cue-and-neighbours helper that calls `markNeighbours` and test cue, boundary, gap and empty-track behavior. `subtitle-tutor/extension/lib/cues.js:59`, `subtitle-tutor/server/test/cues-lib.test.js:12`.
- [x] Test PATCH fill, non-overwrite, alternate write-once behavior and legacy null text on an isolated server. `subtitle-tutor/server/test/marks.test.js:151`, `subtitle-tutor/server/test/marks.test.js:163`, `subtitle-tutor/server/test/marks.test.js:177`.
- [x] Write the Playwright spec for a mark with an empty overlay on the local `video.html` fixture and a stubbed mark-lines reply. The stub uses a page init script, and Playwright fulfills the synthetic YouTube URL and media from the local fixture. No production test hook is needed. The test asserts the empty POST, the following PATCH for the same client ID, its body and the still-empty overlay. `subtitle-tutor/e2e/tests/marks.spec.js:8`, `subtitle-tutor/e2e/tests/fake-server.js:95`.
- [ ] Execute the browser scenario through its assertions. Playwright stopped at launch because its Chromium executable was missing.

## Tests

| From | Command | Result |
| --- | --- | --- |
| `subtitle-tutor/server` | `node --test test/cues-lib.test.js test/marks.test.js` | 22 passed, 0 failed on the targeted run |
| `subtitle-tutor/server` | `npm test` | Final run 99 passed, 0 failed, 0 skipped. The earlier run exposed one injection assertion that needed the new cue helper in its expected script order. |
| `subtitle-tutor/server` | `npm run test:integration` | 2 passed, 2 failed, 2 skipped. The two ffmpeg decode tests returned a null process status. Both recognition cases skipped after Whisper did not become ready in 60 seconds. |
| `subtitle-tutor/e2e` | `npx --no-install playwright test tests/marks.spec.js --grep 'late caption patch' --output ([IO.Path]::Combine([IO.Path]::GetTempPath(), 'st-7b-playwright-' + [guid]::NewGuid()))` | 0 passed, 1 failed at browser launch. Chromium revision 1255 was missing. |
| Repository root | `node --check <file>` for each of the 13 changed classic/CommonJS JS files below | 13 passed, 0 failed |
| Repository root | `node --check $tempModule` after copying `subtitle-tutor/extension/background.js` to a temporary `.mjs` | 1 passed, 0 failed |
| Repository root | `node -e "JSON.parse(require('node:fs').readFileSync('subtitle-tutor/extension/manifest.json', 'utf8'))"` | Exit 0 |
| Repository root | `git diff --check` | Exit 0 |

## Files changed

- `subtitle-tutor/extension/background.js`
- `subtitle-tutor/extension/content.js`
- `subtitle-tutor/extension/lib/cues.js`
- `subtitle-tutor/extension/manifest.json`
- `subtitle-tutor/extension/yt_main.js`
- `subtitle-tutor/server/learning/db.js`
- `subtitle-tutor/server/learning/marks.js`
- `subtitle-tutor/server/server.js`
- `subtitle-tutor/server/test/cues-lib.test.js`
- `subtitle-tutor/server/test/injection.test.js`
- `subtitle-tutor/server/test/marks.test.js`
- `subtitle-tutor/server/test/yt-overlay.test.js`
- `subtitle-tutor/e2e/tests/fake-server.js`
- `subtitle-tutor/e2e/tests/helpers.js`
- `subtitle-tutor/e2e/tests/marks.spec.js`
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-7b-report.md`

Proposed commit message

```text
feat(marks): enrich YouTube marks with late English captions
```

## Controller checks

- Run the Playwright marks spec with bundled Chromium. On real YouTube, verify that a blind mark with author captions gains cue context and a differing ASR mark retains its original line plus the labeled alternate. Check that playback continues and YouTube captions stay hidden during the lookup.
- Check a real video with unavailable timedtext and navigate during a pending lookup. The expected result is the original timestamped mark. A later mark can make its own lookup if the earlier response was empty.
- Rerun integration with working ffmpeg and Whisper.
