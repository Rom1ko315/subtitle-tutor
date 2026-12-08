### Task 7b: Text for marks without subtitles (step 5 follow-up)

Spec: rework plan step 5; Astra №21, №22, №32; similar-projects Б1, Г6. Gives «blind» marks
(overlay off, clean screen) their line and gives ASR marks a second opinion.

- DB: `ALTER TABLE marks ADD COLUMN alt_text TEXT` and `ADD COLUMN alt_source TEXT` (guarded by a
  column check, non-destructive). `PATCH [путь вне проекта] {text, prev, next, source}` only fills a mark
  whose `text` is empty; `{alt_text, alt_source}` may always be set once.
- `yt_main.js`: new message `yt-mark-lines {videoId, t, requestId}` → reply with the cue at `t` and
  its neighbours from the video's English track (author track preferred, auto-captions `asr`
  allowed), using the direct `fetchTrack` path ONLY — never `fetchThroughPlayer` (it loads the
  captions module and may flash YouTube's own captions during playback). Cache one transcript per
  videoId in the page. No track / PO-token wall → reply empty, nothing else happens.
- content.js after a successful YouTube video mark: `source:'none'` → ask `yt-mark-lines`, then
  `PATCH` text/prev/next with `source:'youtube-late'`; `source:'asr'` → ask the same and PATCH
  `alt_text` (+ `alt_source:'youtube'|'youtube-asr'`) when the YouTube line differs. Background,
  no UI, no retry loop; failure keeps the mark as is (time + url are enough to return).
- Not now: re-recognizing the stored scene with Whisper on reopen (Astra №21 «M» variant) —
  only if the pilot shows many blind marks on videos without any YouTube captions.
- Tests: `lib/cues.js`-style pure helper for picking cue+neighbours from a transcript at `t`
  (reuse `markNeighbours`); server PATCH rules (no overwrite of non-empty text, alt_text once);
  e2e: on video.html a mark with empty overlay gets its text from a stubbed `yt-mark-lines` reply.

