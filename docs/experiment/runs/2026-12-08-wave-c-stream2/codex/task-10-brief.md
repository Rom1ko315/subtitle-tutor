### Task 10: Reading (step 8)

Spec: rework plan step 8.

- content.js, top frame only, pages without a main video: reading time accrues when the tab is
  visible and focused and there was scroll/mouse/key activity in the last 60 s; language =
  `<html lang>` 2-letter, else a heuristic in `extension/lib/lang-detect.js` (pure, tested: share
  of Latin letters + English stopword ratio on `document.body.innerText` sample ≤ 5000 chars).
  Sent as `kind:'reading'`, site/channel = hostname, title = document.title (only for English),
  via the same `cs:watch` path. Excluded sites: `config.journal.excludeSites` (hostname suffixes,
  default `["docs.", "developer.", "learn.microsoft.com", "github.com", "stackoverflow.com"]`,
  the owner edits it) → not counted.
- Mark on a page: Alt+Right with a non-empty selection → `{kind:'reading', term: selection
  (≤80 chars), text: the sentence around the selection (≤400 chars), url, title, lang}`. Without a
  selection on a non-video page → nothing (no error UI). Sentence extraction in
  `lib/lang-detect.js` or `lib/sentence.js` (pure, tested).
- **Video pages too (Astra №11, Б4):** the first reading is the comment thread under the video
  just watched. Today `content.js` ignores the selection when the frame owns a video
  (`mark:make` handler and the keydown fallback pass `''`). New rule on every page, YouTube
  included: a non-empty selection OUTSIDE the player/overlay → reading mark (as above, plus
  `videoId` of the page so the review can link the comment to the video); no selection → the
  usual video mark. Reading TIME on a video page is not counted separately (watch time already
  runs). The selection is not cleared, the video is not paused.
- Tests for lang-detect / sentence; journal accepts `kind:'reading'`; e2e on video.html with a
  comment-like block: selection + Alt+M → reading mark with the sentence; no selection → video
  mark (existing test keeps passing).

