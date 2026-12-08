### Task 2: Sentences from a transcript + `[путь вне проекта]` (lib + server)

**Files:**
- Create: `subtitle-tutor/extension/lib/sentences.js` (classic script; `globalThis.ST_Sentences`
  and `module.exports`, same pattern as `lib/cues.js`)
- Modify: `subtitle-tutor/server/prompts.js` (`local.translateSentence`), `router.js`
  (`translateSentence`), `server.js` (`[путь вне проекта]`, `[путь вне проекта]` clears this cache too),
  `subtitle-tutor/extension/manifest.json` (add `lib/sentences.js` before `content.js`)
- Test: `subtitle-tutor/server/test/sentences-lib.test.js`, `subtitle-tutor/server/test/translate-sentence.test.js`

**Interfaces:**
- Consumes: `translate-check.checkOne` (Task 1).
- Produces (`ST_Sentences`):
  - `buildSentences(lines: {start, end?, text}[], { lang: 'en'|'ru' }) → { start, end, text }[]` —
    sorted by start, non-overlapping, times in seconds.
  - `sentenceAt(sentences, t) → index | -1`.
  - `nextToTranslate(sentences, t, isDone: (i) => boolean, horizonSec = 60) → index | -1`.
- Produces: `POST [путь вне проекта]` body `{ text, from, to, videoId, title?, channel?,
  before?: {text, translation}[] (≤2), after?: string[] (≤1) }` → `{ translation, provider, fallback,
  cached: boolean, unsure: boolean }`. Server cache key `videoId|from>to|text`, at most 3000 entries.
- Produces: `router.translateSentence({ text, from, to, title, channel, before, after, signal })`
  → `{ result: string, provider, fallback, unsure: boolean }`.

- [ ] **Step 1: tests for `buildSentences`** with SYNTHETIC fixtures written for the test (do not copy
  real subtitles into the repo), each in EN and RU:
  - punctuated auto-captions shaped like YouTube JSON3: each line's `end` overlaps the next line's
[строка из ролика скрыта при публикации]
    a sentence's start/end are interpolated by character position inside the line, and a line's
    effective end is `min(end, next.start)`;
  - `>>` speaker marks: removed from the text and always a sentence boundary;
  - abbreviations and numbers: "Mr. Smith", "U.S.", "e.g.", "3.5", "J. K. Rowling"; «т. е.», «и т. д.»,
    «А. С. Пушкин», «в 1990 г. он» — not boundaries; «…», «?!», closing quotes/brackets after the
    punctuation — boundaries;
  - no punctuation at all (Whisper-style lowercase): cut at a pause ≥ 0.8 s between lines
    (`next.start − end`), otherwise at a line boundary once the sentence has ≥ 20 words; never more
    than 12 s, never fewer than 4 words unless the text ends;
  - a punctuated "sentence" of 60 words over many lines: cut at a line boundary so no piece is longer
    than 30 words / 12 s (EN) and 25 words / 12 s (RU);
  - lines without letters ("[Music]", "♪") are skipped; `[ __ ]` (a censored word) stays in the text;
  - `sentenceAt`: inside, at the edges (−0.1 s early, +0.5 s late tolerance, but never past the next
    sentence's start), in a gap > 1.5 s → −1; after a seek back and forward;
  - `nextToTranslate`: the current sentence first, then the next ones in order, skips done ones,
    stops at `t + horizon`, returns −1 when all are done; after a seek it starts from the new place.
- [ ] **Step 2: run, fail; implement `sentences.js`; run, pass.**
- [ ] **Step 3: sentence prompt + router.** `prompts.local.translateSentence(from, to)`: translate ONE
  sentence of a video's subtitles; the user message has `Video: <channel> — <title>` (only if known),
  `Earlier:` (`- text => translation`), `Next:` (`- text`) and, LAST, `Translate: <text>`; context is
  only for pronouns, names and terms — never translate it, never move its meaning into the answer; if
  the text is a fragment, translate it as a fragment; `idiomRule(from, to)`; output only the
  translation. `temperature: 0`, `maxTokens ≈ 60 + 2·text.length` capped at 600.
  `router.translateSentence`: one request; `checkOne`; on a suspect answer ONE retry without `Next:`
  and without `Video:`; still suspect → return it with `unsure: true`.
- [ ] **Step 4: `[путь вне проекта]`** with cache (unsure answers not cached); `[путь вне проекта]`
  also clears it and reports the count. `videoId` is required (else 400), `text` ≤ 600 chars.
- [ ] **Step 5: `translate-sentence.test.js`** (stubbed model): context is in the user message in the
  order above and the title line is present only when given; cache hit on the same videoId+text, miss
  on another videoId; an over-long answer → one retry without Next/Video → unsure not cached; RU→EN case.
- [ ] **Step 6:** `npm test`, `node --check`. Proposed commit message.

