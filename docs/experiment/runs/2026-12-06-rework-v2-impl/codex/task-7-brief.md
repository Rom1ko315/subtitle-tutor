### Task 7: Marks (step 5)

Spec: rework plan step 5 + owner decision 3.

- Manifest: command `seek-forward` (Alt+Right) replaced by `mark` with suggested key `Alt+Right`,
  description «Метка / Mark». Background: `mark` → `chrome.tabs.sendMessage(activeTab,
  {type:'mark:make'})` to all frames; the frame that owns the main video (or the top frame for
  page text) answers. If the panel is open it must not swallow the command (panel `onHotkey`:
  `mark` is forwarded the same way, not handled as seek).
- content.js builds the mark: `{kind:'video', t, text, prev, next, source ('youtube'|'asr'|'track'
  |'dom'|'none'), videoId, channelId, channel, title, url, lang}` using the overlay's current
  lines (`lib/cues.js` neighbours; if between lines → the last finished line and the next one).
  If ASR text lags (tab-capture source), use t − `config` lag (store `source` so the review knows).
  If no text at all → mark still saved with empty text (`source:'none'`).
- Confirmation: a dot in the video corner for 1 s (no sound, no pause). Video is never paused.
- Alt+Right conflict (audit): on Windows Chrome's own Alt+Right = «history forward» may win over the
  extension command. Add an in-page keydown fallback in content.js: `Alt+Right` and `Alt+M` →
  `preventDefault()` + `stopPropagation()` + make a mark (skip in inputs/contenteditable; dedupe
  with the command within 300 ms). The owner verifies in real Chrome which path fires.
- e2e (`e2e/tests/marks.spec.js`): on video.html with canned lines, press Alt+M at a known time →
  fake server receives `POST /marks` with the expected text/prev/next; the 1 s dot appears; the
  video keeps playing; the page did not navigate.
- Server: table `marks(id INTEGER PRIMARY KEY, created_at TEXT, kind TEXT, t REAL, text TEXT,
  prev TEXT, next TEXT, source TEXT, video_id TEXT, channel_id TEXT, channel TEXT, title TEXT,
  url TEXT, lang TEXT, term TEXT, reviewed_at TEXT, review_id INTEGER)`;
  `POST /marks` (validate, cap text 500 chars), `GET /marks?unreviewed=1&limit=`.
- Dictionary click (panel `lookup` and overlay word click) also creates a mark
  `{kind:'word', term:word, text:context-line, ...}` — server-side in `/dictionary` when
  `save!==false` (keep the vocab.json write as is).
- Tests: `server/test/marks.test.js` (route validation, storage, unreviewed filter, dictionary →
  mark with a stubbed dictionary provider); `lib/cues.js` neighbour selection for marks between
  lines.

Acceptance: tests pass; manifest has exactly 4 suggested keys (Alt+S, Alt+Left, Alt+Right=mark,
Alt+R).

## Wave C — NOT executed in this run (owner gate: live check + manual review pilot first)

