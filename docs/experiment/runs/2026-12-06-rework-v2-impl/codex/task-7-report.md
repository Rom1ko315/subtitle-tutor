# Task 7 report — Marks

Status **DONE_WITH_CONCERNS**

All paths below are relative to the repository root.

## Requirement checklist

- [x] Manifest replaces `seek-forward` with `mark`, suggested `Alt+Right`, and the exact description `Метка / Mark`. `subtitle-tutor/extension/manifest.json:46`
- [x] Background broadcasts `{type:'mark:make'}` to all content-script frames in the active tab. The main video’s owner handles the request, or the top frame saves selected page text when there is no video. `subtitle-tutor/extension/background.js:123`, `subtitle-tutor/extension/content.js:421`, `subtitle-tutor/extension/content.js:989`
- [x] An open side panel does not swallow the browser command. The in-panel Alt+Right handler calls the same background path, and Alt+Left still seeks back. `subtitle-tutor/extension/background.js:135`, `subtitle-tutor/extension/sidepanel.js:1212`, `subtitle-tutor/extension/sidepanel.js:1229`, `subtitle-tutor/extension/sidepanel.js:1970`
- [x] Video payload includes `kind`, `t`, `text`, `prev`, `next`, `source`, `videoId`, `channelId`, `channel`, `title`, `url`, and `lang`. Cues come from the overlay first, with support for YouTube, ASR, native tracks, and DOM captions. `subtitle-tutor/extension/content.js:931`, `subtitle-tutor/extension/content.js:940`, `subtitle-tutor/extension/content.js:1082`
- [x] Between overlay lines, the finished line becomes `prev`, the upcoming line becomes `next`, and `text` is empty. The helper also handles overlapping cues. `subtitle-tutor/extension/lib/cues.js:39`, `subtitle-tutor/server/test/cues-lib.test.js:43`
- [x] Tab-capture ASR uses the configured lag for both the cue lookup and saved timestamp, clamped to zero and recorded with `source:'asr'`. MSE cues use the unadjusted video clock. `subtitle-tutor/server/config.json:13`, `subtitle-tutor/extension/sidepanel.js:681`, `subtitle-tutor/extension/sidepanel.js:1625`, `subtitle-tutor/extension/content.js:960`
- [x] A video with no subtitle context still saves a mark with empty text and `source:'none'`. `subtitle-tutor/extension/content.js:967`, `subtitle-tutor/server/test/marks.test.js:91`
- [x] Successful video marks show a corner dot for 1,000 ms without sound, pause, or seek. `subtitle-tutor/extension/content.js:787`, `subtitle-tutor/extension/content.js:845`, `subtitle-tutor/extension/content.js:977`
- [x] The in-page Alt+Right and Alt+M handlers prevent default and stop propagation, skip editable controls, and pair the Alt+Right fallback with the Chrome command within 300 ms. `subtitle-tutor/extension/content.js:551`, `subtitle-tutor/extension/content.js:1017`, `subtitle-tutor/extension/lib/mark-key.js:3`, `subtitle-tutor/server/test/marks.test.js:52`
- [ ] Verify which Alt+Right path fires in real Windows Chrome. The controller owns this browser check.
- [x] Marks Playwright spec uses `video.html`, the shared overlay helpers and fake ASR lines, and Alt+C before pressing Alt+M and Alt+Right at known playback times. `subtitle-tutor/e2e/tests/marks.spec.js:5`, `subtitle-tutor/e2e/tests/helpers.js:66`
- [x] Fake server returns `{ok:true,id}` for `POST /marks`. The spec checks expected text, previous and next lines, dot appearance and clearing, continued playback, and unchanged URL with a forward-history entry. `subtitle-tutor/e2e/tests/fake-server.js:48`, `subtitle-tutor/e2e/tests/marks.spec.js:12`, `subtitle-tutor/e2e/tests/marks.spec.js:35`
- [ ] Execute the browser spec. Test discovery succeeded, and the task brief assigns Chromium execution to the controller because this sandbox cannot launch it.
- [x] `marks` uses all 17 specified columns and types, added through `CREATE TABLE IF NOT EXISTS`. `subtitle-tutor/server/learning/db.js:54`
- [x] `POST /marks` validates the request, caps text at 500 characters, and returns the saved ID. `subtitle-tutor/server/learning/marks.js:17`, `subtitle-tutor/server/learning/marks.js:30`
- [x] `GET /marks?unreviewed=1&limit=` returns newest-first rows, applying the unreviewed filter before the limit. `subtitle-tutor/server/learning/marks.js:14`, `subtitle-tutor/server/learning/marks.js:43`
- [x] Panel and overlay word clicks send their context line and metadata to `/dictionary`. A successful lookup creates a word mark with `term` and `text` when `save !== false`. The existing `vocab.add` call remains in that branch. `subtitle-tutor/extension/sidepanel.js:1550`, `subtitle-tutor/extension/content.js:800`, `subtitle-tutor/extension/content.js:999`, `subtitle-tutor/server/server.js:330`
- [x] `server/test/marks.test.js` covers validation, storage, text cap, unreviewed filtering, successful dictionary persistence with LM Studio stubbed, `save:false`, and a failed lookup. `subtitle-tutor/server/test/marks.test.js:64`, `subtitle-tutor/server/test/marks.test.js:78`, `subtitle-tutor/server/test/marks.test.js:101`, `subtitle-tutor/server/test/marks.test.js:111`, `subtitle-tutor/server/test/marks.test.js:141`
- [x] Cue neighbour selection has unit tests for gaps, overlaps, and timeline boundaries. `subtitle-tutor/server/test/cues-lib.test.js:43`
- [x] Acceptance manifest has exactly four suggested keys, Alt+S, Alt+Left, Alt+Right for `mark`, and Alt+R. `subtitle-tutor/extension/manifest.json:43`
- [x] Full server unit suite passed with 69 tests.

## Verification

| Working directory | Command | Result |
|---|---|---|
| `subtitle-tutor/server` | `node --test test/marks.test.js test/cues-lib.test.js` | Initial focused run had 13 passes, 0 failures, 0 skips. |
| `subtitle-tutor/server` | `npm test` | 69 passes, 0 failures, 0 skips. |
| `subtitle-tutor/server` | `npm test \| Select-Object -Last 9` | Final run had 69 passes, 0 failures, 0 skips. |
| `subtitle-tutor/server` | `npm run test:integration` | 2 passes, 0 failures, 2 skips. Whisper did not become ready in 60 s, so both recognition checks skipped. |
| `subtitle-tutor/e2e` | `npx --no-install playwright test tests/marks.spec.js --list` | 1 test discovered. |
| `subtitle-tutor/e2e` | `npx --no-install playwright test tests/marks.spec.js tests/overlay.spec.js --list` | 6 tests discovered across 2 files. No tests executed. |
| Repository root | `node --check $file` for every changed classic JS file, and `node --check $copy` on temporary `.mjs` copies of `sidepanel.js`, `player.js`, and `tabasr.js` | 15 files passed, 0 failed. |
| Repository root | `git diff --check` | Passed. |

The PowerShell manifest assertion read `manifest.json` with `Get-Content -Encoding UTF8 -Raw | ConvertFrom-Json` and verified all four key mappings and the exact description. An earlier inline `node -e` attempt was rejected by PowerShell quoting before the assertions ran.

## Files changed

- Extension (10) — `manifest.json`, `background.js`, `content.js`, `sidepanel.js`, `tabasr.js`, `lib/cues.js`, `lib/mark-key.js`, `player.js`, `player.html`, `player.css`
- Server (6) — `config.json`, `server.js`, `learning/db.js`, `learning/marks.js`, `test/marks.test.js`, `test/cues-lib.test.js`
- Playwright (4) — `tests/fake-server.js`, `tests/helpers.js`, `tests/overlay.spec.js`, `tests/marks.spec.js`
- Controller report (1) — `.superpowers/sdd/2026-12-06-rework-v2-impl/task-7-report.md`

Proposed commit message — `feat: save video and dictionary marks for review`

## Controller checks and implementation decisions

- In real Windows Chrome, verify Alt+Right with a forward-history entry, with the panel closed, open, and focused. Check that the command or in-page fallback saves exactly one mark without navigation. Verify Alt+M and Alt+Left separately.
- Run the marks and overlay specs in Playwright. Check iframe ownership, fullscreen dot positioning, the bundled local player shortcut, and both word-click entry points in Chrome.
- The default `marks.tabCaptureLagSec` is 3 seconds. Verify the estimate with actual tab capture. The selected text in a top-level page without a video is stored as a `page` mark with no playback time.
- The bundled local player uses the existing runtime-message pattern for extension pages and saves the file’s logical timestamp. `subtitle-tutor/extension/background.js:126`, `subtitle-tutor/extension/player.js:715`

## Fix round 1

- [x] Both tab-capture result checks now reject only identifiable, different videos. The shared comparison normalizes web URLs, player URLs with a fingerprint, and local file URLs. The panel resolves provisional file URL IDs through its existing fingerprint cache. If a provisional ID and a fingerprint cannot yet be matched, the result stays eligible. Unit coverage includes empty IDs, aliases, and genuine mismatches. `subtitle-tutor/extension/lib/video-id.js:42`, `subtitle-tutor/extension/sidepanel.js:670`, `subtitle-tutor/extension/tabasr.js:101`, `subtitle-tutor/server/test/video-id-lib.test.js:36`
- [x] The in-page shortcut cancels the key only in the main video’s owner frame or in a frame with a non-empty selection. Editable elements still pass through. The new Playwright case observes an uncancelled Alt+Right on an article page and checks for zero mark requests. `subtitle-tutor/extension/content.js:1026`, `subtitle-tutor/e2e/tests/marks.spec.js:67`
- [x] A failed dictionary mark insert logs a warning while the successful lookup response and vocabulary write proceed. The route test stubs the insert to throw. `subtitle-tutor/server/server.js:335`, `subtitle-tutor/server/test/marks.test.js:152`
- [x] The panel already maps each capture chunk to the video clock. It projects the playback snapshot to the chunk’s wall-clock start, then scales segment offsets by playback rate before forwarding the lines. The mark now saves the unadjusted `video.currentTime`. It only looks back by the configured lag when the capture track ends before the mark and a recent cue actually matches the adjusted lookup time. The capture cache keeps at most 400 lines. The new Playwright case checks that a mark at 5 s can select a recently captured cue while still storing 5 s. `subtitle-tutor/extension/sidepanel.js:675`, `subtitle-tutor/extension/content.js:429`, `subtitle-tutor/extension/content.js:941`, `subtitle-tutor/extension/content.js:968`, `subtitle-tutor/e2e/tests/marks.spec.js:95`

Verification:

- From `subtitle-tutor/server`, `npm test | Select-Object -Last 14` finished with 71 passes, 0 failures, and 0 skips.
- From `subtitle-tutor/e2e`, `npx --no-install playwright test tests/marks.spec.js --list` discovered all 3 marks specs. The controller reported 8/8 before this round. Execution of the updated specs remains with the controller.
- `node --check` passed on all 8 changed JS files. `sidepanel.js` and `tabasr.js` were checked using temporary `.mjs` copies.

Changed 8 source and test files plus this report. All changes are in the working tree.
