# Fix: YouTube's own captions turn on by themselves (C1 remark 1). Implementer report (Claude)

Branch `wave-c`, main copy. No git commands were run except read-only `git show`/`git diff`. No other agents were used.

## Checklist

| # | Item | Where (extension/yt_main.js unless noted) | Tests |
|---|------|---------------------------------------|-------|
| 1 | Player lines cached per `trackKey(videoId, track)`: a pending read is shared, a successful read is kept (so the track is toggled at most once per video), and a toggle that brings no lines starts a 60 s cooldown. The cache holds at most 8 tracks. `vssId` is passed along with languageCode/kind (`trackOption`). | `fetchThroughPlayer` :447, `trackOption` :348 | yt-overlay.test.js:492 (panel + mark + later overlay → 1 toggle, vssId passed), :511 (timeout → cooldown → retry after 60 s) |
| 2 | Baseline: raw strings of both keys from localStorage and sessionStorage (absent = null), captured under the lock before the first toggle in the tab (:476). It is refreshed on a trusted CC click or a bare `c` key outside inputs (:386, :389 → `onOwnerCaptionToggle` :363), or on a `storage` event from another tab (:397). | :255–:290, :363–:411 | :573 (owner's setting kept), :590 (storage event) |
| 3 | A style that hides `#movie_player .ytp-caption-window-container, #movie_player .caption-window` is injected before loadModule (:485). A 10 s fail-safe removes it (:302). After the end state it is removed at once if captions end ON; if they end OFF it is removed at the 1 s step. | `hidePlayerCaptions` :300 | the unit fake records `hidden` on every render (`assertCaptionsLeftAlone`); the e2e sampler (helpers.js:186) |
| 4 | Storage is restored right after setOption (:520), twice in finish() (:496, :506) and once more 1 s later (:510). This happens every time, including when the video changed mid-read. | `restoreCaptionKeys` :275 | :511, :534 (sessionStorage included) |
| 5 | End state: captions are ON only if `ownerCaptionsOn`, using the owner's own track saved before the borrow when he had one. Otherwise they go OFF through `setOption('captions','track',{})` + `unloadModule` (:498), and storage is restored again afterwards. The OFF step also runs after SPA navigation: `yt-navigate-finish` ends a pending read at once (:721). | finish() :488 | :534 (navigation), :511 |
| 6 | If the owner presses CC during our read, `ownerCaptionsOn` is set and the captions are turned on after finish. His press counts as a new setting, so the baseline is re-read after the "on" step (:506). | :363 | :553 |
| 7 | One-time cleanup: content.js (top frame only) sends `yt-cc-cleanup` while `ccCleanupDone` is not set (content.js:1582). yt_main removes a persistence key that holds "true" and turns the captions off for up to 10 s, unless the owner pressed CC (:415, :436). It then posts `yt-cc-cleanup-done`, and content.js sets the flag (content.js:1574). An owner's CC press also posts `done`. | :415–:445, content.js:1574–:1585 | yt-overlay.test.js:608, :622; e2e overlay.spec.js:455 |
| 8 | Marks with lateTextViaPlayer use the same `fetchThroughPlayer` (:690). There is no separate toggling. | :690 | :492; e2e marks.spec.js:382 |

E2E (fake `#movie_player` that copies the proven behaviour, in helpers.js:186; `fakeYouTube` helper :286; switchable flag fake-server.js:165):
- overlay.spec.js:418: translation text comes through the player, keys stay byte-identical to the seeded values, the sampler never saw a caption window, the call order is load/set en/set ''/unload, and after `page.reload()` captions are off.
- overlay.spec.js:439: the owner clicks CC first → captions stay on, the keys are identical to what his click stored, and after reload they start on.
- overlay.spec.js:455: an old trace is removed once (`ccCleanupDone` set, captions off, sticky key untouched), and a later "on" setting of the owner is kept.
- marks.spec.js:382: a blind mark with lateTextViaPlayer:true gets its text from the player (diag source `player`), the keys are untouched, and no caption window was ever visible.
- All 4 e2e cases and the 9 new or changed unit cases were first seen failing on the HEAD code (for e2e, the HEAD yt_main.js/content.js were copied in temporarily and then restored).

## Test runs
- `cd subtitle-tutor/server; npm test` → 335 tests, 335 pass, 0 fail.
- `cd subtitle-tutor/e2e; npx playwright test` → 41 passed, 1 skipped (real-server.spec.js, which needs `ST_E2E_REAL=1`; it was already skipped before).
- `node --check` passes for extension/yt_main.js, extension/content.js and e2e/tests/{helpers,fake-server,overlay.spec,marks.spec}.js.

## Files changed
- subtitle-tutor/extension/yt_main.js
- subtitle-tutor/extension/content.js
- subtitle-tutor/server/test/yt-overlay.test.js (harness: fake timers, fake localStorage/sessionStorage, a fake player that copies the proven storage behaviour, CC button, style tracking; the old `['load','captions','unload']` assertion is now `['load','captions','captions','unload']` with storage checks)
- subtitle-tutor/e2e/tests/helpers.js, fake-server.js, overlay.spec.js, marks.spec.js

Proposed commit message: `Субтитры YouTube больше не включаются сами: текст через плеер со скрытием, возвратом настроек и выключением; разовая чистка следа`

## Deviations from the advisor plan, and why
1. **Cross-tab lock (Web Locks, `navigator.locks`, built in, no dependency)** around every borrow, the storage-event baseline update and the cleanup. Without it, a second YouTube tab could read another tab's temporary "captions on" as its baseline and later write it back. In environments without `navigator.locks` (the vm test) the code just runs without the lock. One side effect: a second borrow in the same tab waits for the 1 s trailing restore.
2. **Storage event**: the baseline takes the event's `newValue` (debounced 500 ms, under the lock) instead of re-reading storage, so a value we restored ourselves cannot overwrite the other tab's change.
3. **`name` is not passed**: the player response's `name` is an object (`{simpleText}`), while the player's own track entries use a string or null, so passing it could stop the track from matching. It is passed only when it is a string. `vssId` is passed when present.
4. **Hide style**: when captions end OFF, the style comes off at the 1 s step instead of right after the end state, so a late render of the old track cannot appear. It still comes off immediately when captions end ON.
5. **Navigation**: `yt-navigate-finish` ends a pending read at once instead of waiting for the 8 s timeout. "Also after SPA navigation" is read as "the end state is applied even if the video changed mid-read". We do not force captions off on every later navigation. A changed video does not start a cooldown.
6. **Cleanup**: only the top frame takes part, because an embedded player has its own partitioned storage. Only the persistence key is removed; the sticky language is left alone. Captions are switched off whenever they show during the first 10 s, unless the owner presses CC.
7. **Consequence of the requirement**: a borrow on a video that YouTube started with captions on because of a stored setting turns them off, unless the owner pressed CC in this tab. The stored setting itself is restored, so the next video starts as YouTube decides.

## Fix round 2 (Fable's review)

The line numbers in the round-1 table above point to the round-1 code. Current locations are listed here. extension/content.js no longer differs from HEAD: the cleanup handshake moved to the new extension/yt_flags.js (item 6).

| # | Change | Where (extension/yt_main.js) | Test (server/test/yt-overlay.test.js) |
|---|--------|------------------------------|------------------------------|
| 1 | Before the borrow: `wasOn = playerCaptionsOn(p)` (:539). If the owner flag is set but his captions are not actually on, the flag is cleared and the baseline is re-read under the lock (:540). That newer stored "off" is his and gets kept. End state: ON only if the owner pressed during the read, or if the owner flag is set and `wasOn` is true. Otherwise OFF, and the flag is cleared. | :539–:546, finish() | :650 (switched off unnoticed → ends off, his stored "off" is kept, also on the next video) |
| 2 | A trusted click inside `#movie_player .ytp-settings-menu` or `.ytp-panel` (`watchMenuChoice` :393) compares both keys at +0 and +500 ms. If they changed, that counts as an owner action: the owner flag is taken from the player state, the baseline is re-read, and cooldowns are cleared. If the change happens during a read, the read ends at once and the choice is left as it is (`'chose'`). | :393, click listener | :674 (a menu track counts as the owner turning captions on), :688 (a menu "Off" during a read) |
| 4 | Reads wait for `ad-showing`/`ad-interrupting` to clear (`waitForAd` :517, checked every 0.5 s for up to 2 min, then the read is re-checked). The panel's `yt-refetch` (:791) and any owner CC/menu action (`clearPlayerCooldowns` :363) clear the 60 s cooldown. | :517, :363, :791 | :705 (ad), :723 (refetch and CC clear the cooldown) |
| 5 | If no timedtext arrives within 3 s, the track is set once more without `vssId` (:565). Storage is restored after that too. The 8 s total timeout is unchanged. I chose a retry over dropping vssId: the retry keeps the exact track match where it works and costs one extra setOption where it does not. | :555–:565 | :745 |
| 7 | A CC press or `c` during the read ends it one tick later, after YouTube has handled the press (:380). There is no 8 s wait and no cooldown. Captions end ON (he can't see the hidden ones, so the press means "I want captions"), and the baseline is re-read as his new setting. | :374–:381 | :566 (rewritten: ends at once, no cooldown, captions stay on) |
| 6 | New extension/yt_flags.js (isolated world, `document_start`, top frame, www/m.youtube.com; manifest.json:44). It reads `ccCleanupDone` and asks yt_main for the cleanup as soon as storage answers, usually before the player reads the key, and it stores the flag on `yt-cc-cleanup-done`. The watch (`turnTraceCaptionsOff` :484) now runs until the video itself has played, using `videoStarted` (no ad and `getCurrentTime() > 0`), plus 4 more checks. The limit is 5 min instead of a fixed 10 s. | yt_flags.js, :452, :484 | e2e overlay.spec.js:455 (now accepts both "never started on" and "switched off") |

Implementation note: the read result's `changed` flag is now `noCooldown`. It is set when the video changed or when the owner ended the read.

Test runs (round 2):
- yt-overlay.test.js: all 7 new or rewritten cases failed first (7 fail / 25 pass); now 32/32.
- `npm test`: 341 tests, 341 pass, 0 fail.
- `npx playwright test`: 41 passed, 1 skipped (real-server.spec.js, which needs `ST_E2E_REAL=1`).
- `node --check` passes on all changed JS, including yt_flags.js.

Files changed (both rounds):
- extension/yt_main.js, extension/yt_flags.js (new), extension/manifest.json
- server/test/yt-overlay.test.js
- e2e/tests/{helpers,fake-server,overlay.spec,marks.spec}.js
- extension/content.js has no change any more.

Proposed commit message (unchanged): `Субтитры YouTube больше не включаются сами: текст через плеер со скрытием, возвратом настроек и выключением; разовая чистка следа`

Round-2 deviations:
- Item 5: a retry instead of dropping vssId (reason above).
- Item 6: the cleanup runs at `document_start` through a new isolated-world script instead of "the first player-ready event", because chrome.storage cannot be read from the MAIN world. The new manifest entry needs an extension reload.
- Item 2: menu changes are detected through the two storage keys, so a menu choice that writes neither key (for example a caption style change) is not treated as a toggle, which is intended. If YouTube wrote the keys more than 500 ms after the click, the change would be missed.

Extra live checks for round 2:
8. CC on with the button, then "Off" in the gear menu, then Alt+T: captions stay off, and the next video starts without captions.
9. A track chosen in the gear menu, then Alt+T: the captions come back on in that track.
10. Alt+T during a pre-roll ad: nothing flickers during the ad, and the text arrives after it.
11. Press CC while the read is in progress (right after Alt+T): the captions come on immediately.

## Fix round 3 (Opus reviewer)

| # | Change | Where (extension/yt_main.js) | Test (server/test/yt-overlay.test.js) |
|---|--------|------------------------------|------------------------------|
| 1 | During our read, a gear-menu change counts as the owner's choice only if a changed key says "off" (persistence) or names a language other than our borrowed track's (sticky, compared on the base language) (`ownersMenuChoice` :404, check :420). Otherwise it is ignored: the read goes on, and our usual restores clean up the player's late "on". Outside a read the behaviour is unchanged. | :404–:421, `state.lang` in borrowPlayerTrack | :767 (the fake player stores "on" 200 ms after setOption while the owner clicks a speed item → the read is not ended, keys stay byte-identical, captions end off); :783 (guard: a menu "Off" with the same late-storing player still ends the read as the owner's choice) |
| 2 | Any `storage` event for the two keys sets `traceWatchStopped` (:452). The cleanup watch then neither turns captions off nor restores (:508). | :452, :508 | :797 (after the cleanup, the owner turns captions on in another tab → no more player calls, captions stay on, his key survives) |

The vm harness got a `storeAfterMs` option (the fake player stores "on" after a delay) and `menuClick()` (a menu click that changes no keys).

Test runs (round 3):
- The two new cases (:767, :797) failed first. :783 passed before and after the fix; it guards that the owner's real menu "Off" still counts.
- yt-overlay.test.js: 35/35.
- `npm test`: 344/344.
- `npx playwright test`: 41 passed, 1 skipped (real-server.spec.js, opt-in only).
- `node --check` passes.

Files: no new files in this round; the list is the same as after round 2.

## What the owner must check live (real YouTube, Chrome)
1. Open a video and let it play, press Alt+C and Alt+T: the translation arrives, YouTube's captions do not flash, the CC button stays off, and in DevTools `localStorage['yt-player-caption-persistence']` is unchanged.
2. Open the next video (SPA navigation) and reload the page: native captions did not turn on by themselves.
3. Press CC himself, then Alt+T: the captions stay on in the language he chose.
4. If YouTube currently starts every video with captions because of the old trace: after the extension is reloaded, the first YouTube page switches them off once and `ccCleanupDone` appears in the extension's storage.
5. Check that `setOption` with `vssId` still selects the track (the translation arrives). If it does not, remove `vssId` in `trackOption`.
6. With lateTextViaPlayer on: a blind Alt+M fills its text, and the captions behave as in point 1.
7. With two YouTube tabs open, Alt+T in one does not turn on captions in the other.
