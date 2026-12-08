### Task 3: Sentence mode on YouTube (yt_main + content + background)

**Files:**
- Modify: `subtitle-tutor/extension/yt_main.js` (new request/reply pair for the spoken-language
  transcript), `subtitle-tutor/extension/content.js` (sentence mode state, prefetch, render),
  `subtitle-tutor/extension/bg-asr.js` (`cs:translate-sentence` → `[путь вне проекта]`, 28 s timeout)
- Test: `subtitle-tutor/server/test/sentence-mode-lib.test.js` if any pure logic is moved into
  `lib/sentences.js`; `subtitle-tutor/e2e/tests/overlay.spec.js` for the fallback path

**Interfaces:**
- Consumes: `ST_Sentences` (Task 2), `[путь вне проекта]` (Task 2), line mode (Task 1).
- Produces: window messages `yt-translation-request {videoId, requestId}` → `yt-translation-transcript
  {videoId, requestId, lang, kind, lines, error?}`.

- [ ] **Step 1: yt_main.** On `yt-translation-request` pick the track with the existing
  `chooseTrack(tracks, audioLang(pr))` logic (spoken language; manual before `asr`), accept only
  `en`/`ru`; read it with the existing `readTrack` (it already handles the PO-token fallback);
  reply with `lang` (2 letters), `kind`, `lines` or an `error`. Same retries as `loadOverlay`.
- [ ] **Step 2: content.js state.** Per `subVideo`: `sentenceMode = { requestId, lang, sentences,
  done: Map<key, translation>, retryAt: Map<key, ms>, busy }`. Request the transcript when translation
  is turned on (Alt+T) on a YouTube video with subtitles on, or when subtitles turn on while
  translation is on — once per video. If `subVideo.author` exists and has the same language, reuse its
  lines instead of a second request. A reply for another video/request is ignored. No transcript or an
  error → line mode stays (Task 1), nothing is shown about it.
- [ ] **Step 3: prefetch.** While translation is on and the video is the subtitle owner: pick
  `nextToTranslate(sentences, currentTime, done-or-retry-pending, 60)`, send ONE request at a time
  through the background with `before` = up to 2 previous sentences with their translations (only
  those already translated), `after` = the next sentence, `title`/`channel` from `ytMeta` of this
  video. `from` = transcript lang, `to` = the other one. Store the answer (an `unsure` answer is shown
  but retried after 20 s; an error → the existing local_busy/low_memory/down notice logic, as in line
  mode). After a seek the next pick naturally starts from the new time; the in-flight request is not
  aborted, its answer is stored. Requests stop when translation is off, the tab is hidden, or the video
  changes.
- [ ] **Step 4: render.** In sentence mode the text under the line is the translation of
  `sentenceAt(sentences, currentTime)` (or nothing while it is being fetched), independent of which
  line source (YouTube author track or Whisper) paints the original line. Without sentence mode —
  line mode exactly as Task 1 left it. `translationsResetAt` clears `done`/`retryAt` too.
- [ ] **Step 5: navigation.** On a new `subVideo` (SPA navigation) the old sentence state is dropped and
  a late reply for the old video is ignored; Alt+T state behaves as today.
- [ ] **Step 6: tests.** Pure parts in `lib/sentences.js` get unit tests. In e2e (video.html is not
  YouTube, so sentence mode never starts there) assert that line mode still works unchanged with
  translation on. List in the report what can only be checked on real YouTube.
- [ ] **Step 7:** `npm test`, `node --check` (content.js, yt_main.js, bg-asr.js are classic scripts).

