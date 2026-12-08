### Task 6: Subtitles over the video, recognition without the panel (step 4)

Spec: rework plan step 4 (variant Б) + owner decision 2. Hardest task.

Architecture: **background.js owns stream-ASR sessions per tab**; content.js only forwards MSE
fragments and renders the overlay; the side panel becomes a consumer.

- `background.js` new module `extension/bg-asr.js` (ES module imported by the service worker —
  change manifest background to `"type":"module"` if needed, check that existing code still works):
  `start(tabId, frameId, videoId)`, `stop(tabId)`; receives `cs:mse` fragments from content, queues
  them in order to `POST [путь вне проекта]` (move the logic from `sidepanel.js pushMse`), runs
  `[путь вне проекта]` once per second with the video time reported by content (`cs:time {t, paused,
  rate}` every 1 s while ASR is on), and sends new lines to the tab (`{type:'asr:lines', lines,
  ahead, status}`) and broadcasts `asr:lines` for the panel. On tab close/navigation → `stop` +
  `[путь вне проекта]`. Fallback to tab capture is NOT required in this task (panel keeps its own
  fallback).
- Hotkey: new command `toggle-subs` (suggested key none — Chrome allows only 4; document that the
  owner assigns it in `chrome:[путь вне проекта]`) AND an in-page key handler in content.js:
  `Alt+C` toggles own subtitles, `Alt+T` shows the Russian translation of the current line for 5 s
  (via background → `[путь вне проекта]` with neighbours). Do not steal keys when focus is in an
  input/textarea/contenteditable.
- Text source priority for the overlay: (1) YouTube captions from the player response when the
  track is English and NOT auto-generated (`kind !== 'asr'`) — no Whisper needed; (2) stream ASR
  when the user toggled subs on; (3) nothing. Recognition is OFF by default. The on/off choice is
  remembered per channel (`chrome.storage.local subsByChannel[channelKey] = true|false`, channelKey
  = YouTube channelId or hostname) and auto-applied on the next video of that channel.
- Transport: content.js ↔ background over a long-lived port `chrome.runtime.connect({name:'asr'})`
  (fragments, `cs:time`, `asr:lines`); background keeps per-tab ASR state in
  `chrome.storage.session` so a worker restart resumes (re-push init segment on reconnect).
- Overlay lives in a closed-mode **Shadow DOM** host (styles isolated from YouTube), synced strictly
  by `video.currentTime`; on `seeking` the displayed line is cleared and re-selected.
- e2e (`e2e/tests/overlay.spec.js`, fake server returns canned `asr:lines`): Alt+C on video.html →
  `[путь вне проекта]` calls arrive; overlay shows the canned line at the right time; at rate 1.25 and
  after a seek back the shown line matches `currentTime`.
- Overlay rendering in content.js (frame with the main video): a positioned div over the video
  (handles fullscreen: attach to `document.fullscreenElement` when it contains the video; resize
  with ResizeObserver), bottom-centred, max 2 lines, readable (white text, dark translucent
  background, font scales with video height), `pointer-events:none` except words (words are
  clickable → dictionary lookup later). Current line = line whose [start−0.1, end+0.25] contains
  the video time (same rule as `highlightPane`). Hidden between lines. Works at playbackRate 1.25.
  Small status dot when ASR is on but no text is ready yet.
  Put the line-selection logic in `extension/lib/cues.js` (pure, node-tested: current line at t,
  neighbours, seek backwards/forwards).
- Side panel: `startStreamAsr` / `streamTick` / `pushMse` call into background (`bg:asr-start`,
  `bg:asr-stop`) and listen to `asr:lines` instead of talking to `[путь вне проекта]` themselves, so there is
  ONE session per tab whether the panel is open or not. Panel-open behaviour must stay working
  (transcript pane fills from `asr:lines`).
- content.js must stop requiring `panelActive()` for: MSE forwarding (when bg ASR is on), time
  reports while ASR is on, watch accounting, overlay.
- i18n keys for all new strings.
- Tests: `server/test/cues-lib.test.js` for `lib/cues.js`. Background queue logic (ordering,
  init segment once, re-push after `status:'none'`) in `extension/lib/asr-queue.js` (pure, tested).

Acceptance: unit tests pass; `node --check` / module syntax check on all changed extension files
(copy ES modules to `.mjs` and `node --check`); manifest valid. Real-browser check (sync on a
screen recording, seek, 1.25×) is done by the controller/owner.

