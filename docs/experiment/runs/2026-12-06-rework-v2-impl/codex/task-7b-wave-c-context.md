## Wave C, stream 1, first task: K1 (e2e only) + Task 7b, on branch `wave-c` (created from diag-memory)

Read the Wave C section of docs/plans/2026-12-06-rework-v2-impl.md INCLUDING both «Overrides of 2026-12-08» blocks (they win over older text), the Bug K1 section and Task 7b with its 2026-12-08 note.

7b is a PORT, not a fresh design. Reference implementation: the unreviewed WIP commit `18bf558` (read it with `git show 18bf558`; do NOT cherry-pick, do NOT touch branch rework-v2). Keep its server part (`alt_text`, `alt_source` columns guarded by a column check; `PATCH [путь вне проекта]` — marks are queued offline, so the client id is the key; PATCH rules: fills `text/prev/next/source` only when `text` is empty; `alt_text/alt_source` set once) and its content.js/background.js flow. Rewrite the yt_main.js part on the CURRENT loader: `captionTracks`, `chooseTrack`, `readTrack`/`fetchTrack` as they are now, and the shared read cache used by the translation's sentence mode.

Transcript source for a mark, in this order:
1. the spoken-language transcript already loaded for this video by the translation's sentence mode or by the overlay author track (reuse, no new request);
2. a direct `fetchTrack` of the English track (author track preferred, `asr` allowed) — NO player fallback;
3. only if config `marks.lateTextViaPlayer` is true (new key, default **false**): the player fallback (`fetchThroughPlayer`), which may flash YouTube's own captions. The owner decides at stop C1 whether to switch it on.
Nothing found → the mark keeps time + url only (no retry loop, no UI).

Measure for the report (not in tests): add a debug counter in diag (server `diag.record('mark-late-text', {source: 'reuse'|'direct'|'player'|'none'})`) so the controller can count at C1 how often each path delivered text.

K1: only the e2e test from the plan (KeyboardEvent `code:'KeyT'`, `key:'е'`, and the same for C and M → the toggle / mark happens). No hunting.

Tests: the plan's 7b tests (pure helper for cue+neighbours at t reusing `markNeighbours`; server PATCH rules; e2e on video.html: a mark with empty overlay gets its text from a stubbed `yt-mark-lines` reply) + reuse path (a stubbed already-loaded transcript is used without a fetch) + `lateTextViaPlayer:false` never calls the player path. Run npm test (server) and the e2e if Chromium runs in your sandbox (else say so). Do not add a tag; the controller tags `c-7b`.
