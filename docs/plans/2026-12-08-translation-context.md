# Alt+T translation: context without bleed, sentences from the YouTube transcript — Implementation Plan

> **For agentic workers:** each task is executed by Codex CLI; the controller (Claude) reviews, runs the
> tests outside the sandbox and commits. Steps use checkbox (`- [ ]`) syntax.

**Goal:** the overlay translation (Alt+T) translates exactly the line or sentence on screen in both
directions (EN→RU and RU→EN). Context helps, but its meaning never moves into the translation. Where
YouTube has a transcript for the spoken language, the translation goes by sentences.

**Architecture:** two modes share one server-side check. *Line mode* (any text source: Whisper,
HDRezka, YouTube author captions) sends the lines to translate plus marked context lines, checks
every answer and re-asks a bad line on its own. *Sentence mode* (YouTube, a transcript in the spoken
language exists, en or ru, manual or auto) builds sentences with start/end times from the transcript,
translates one sentence per request with 1–2 earlier sentences (with their translations), one later
sentence and the video title as context, prefetches ~60 s ahead, and shows a sentence's translation
for as long as the sentence is being spoken.

**Tech stack:** Chrome MV3 extension without a bundler (classic content scripts + `extension/lib/*.js`
UMD-style libs), Node ≥18 server (Express, CommonJS), `node:test`, Playwright e2e, LM Studio (Gemma 4
E4B / 12B).

**Spec:** the owner's request of 2026-12-08 (consultant summary + owner notes), restated here; the
controller's verified findings are in "Findings" below.

## Findings (verified by the controller on 2026-12-08)

- `server.js /translate/lines` drops cached lines from the batch; the model sees only the missing ones
  numbered 1..N. `content.js fetchTranslations` sends 1 line before + the missing line + 4 after,
  so after the first batch the "before" line is cached and dropped. Confirmed.
- Reproduced on E4B with the current prompt (6 Whisper-style lines without punctuation, target first):
  the model **merges lines into sentences** — 6 numbers in, 3 out; line 2's answer holds lines 2+3,
  line 3's holds 4+5+6, lines 4–6 come back empty. A Russian batch with punctuation came back fine.
- `content.js` stores `''` for a line the model skipped and never asks again (`translations.has`).
  A bad line lives until the tab reloads; on the server until restart (cache 5000, key = exact text).
- The reported video has **only English auto-captions (`kind: 'asr'`)**. The overlay takes YouTube
  captions only when they are English and NOT auto (`yt_main.js loadOverlay`), so that overlay text
  came from Whisper, not from YouTube. Whisper loses punctuation when its prompt (the previous two
  lines, `stream-asr.js:216`) has none. YouTube's own auto-captions for that video DO have
  punctuation now. JSON3 auto-caption events overlap: each event ends after the next one starts.
- `temperature: 0` for translation and cleanup and the idiom rule (`prompts.js IDIOMS/idiomRule`)
  are in place (commit bf31235).

## Global Constraints

- Work on branch `diag-memory`. Do not push, do not merge, do not touch `rework-v2`.
- No new dependencies, no bundler. Unit tests with `node:test` in `subtitle-tutor/server/test/`
  (`npm test` from `subtitle-tutor/server`). Extension libs are tested from there as in
  `test/cues-lib.test.js` (`require('../../extension/lib/<name>.js')`).
- `node --check` every changed classic JS file; ES modules (sidepanel.js etc.) via a temp `.mjs` copy.
- All UI strings through `extension/i18n.js`, ru and en keys together. Code comments in English, short.
- Server listens on 127.0.0.1 only; content scripts reach the server only through the background.
- Never touch `server/data`, `server/settings.json`, `server/logs`, `server/tuned.json`, `config.json`
  model settings. Tests use temp dirs.
- Both directions everywhere: EN→RU and RU→EN. Every new test that has an English case has a Russian
  case too.
- Do not look outside the repository (no Desktop/Downloads/C:\ listings). The repository is public:
  no names of the owner's other projects, nothing about what else LM Studio is used for.
- Do not change the global LM Studio settings.
- Another pending task (closing the server window: SIGHUP, unload our model) will touch
  `server.js` shutdown code and `lmstudio.js`. Do not refactor those parts.
- Do not run `git add/commit` (read-only `.git` in the sandbox). Leave changes in the working tree.

## Review Focus

1. A correct translation that is naturally longer or shorter (idioms, short exclamations like
   "Uh-huh." → «Ага.», Russian → English shrinking) must NOT be flagged by the check; otherwise every
   such line costs an extra request and is never cached.
2. Rewinding (seek back/forward, both far and within the same sentence) must show the right
   sentence's translation at once if it is cached, and the prefetch must restart from the new place.
3. Text-source switch: the YouTube transcript arrives seconds after Alt+T was pressed, or fails, or
   the user goes to the next video (SPA navigation) — Alt+T must keep working and never show the
   previous video's translations.
4. Auto-captions without punctuation, or with a 60-word "sentence", must still give sentences of a
   readable size (≤ ~12 s on screen).
5. Russian text: abbreviations («т. е.», «и т. д.», initials «А. С.»), «…», «?!» must not split or
   glue sentences wrongly.

---

### Task 1: Line mode — context lines, the answer check, retry, reset (server + overlay + panel)

**Files:**
- Create: `subtitle-tutor/server/translate-check.js`
- Modify: `subtitle-tutor/server/prompts.js` (`local.translateLines`), `subtitle-tutor/server/router.js`
  (`translateLines`), `subtitle-tutor/server/server.js` (`/translate/lines`, new `/translate/reset`)
- Modify: `subtitle-tutor/extension/content.js` (`fetchTranslations`, `lineTranslation`, reset),
  `subtitle-tutor/extension/bg-asr.js` (`cs:asr-translate` passes `before`/`after`),
  `subtitle-tutor/extension/sidepanel.js` + `sidepanel.html` + `i18n.js` (reset button)
- Test: `subtitle-tutor/server/test/translate-check.test.js`, `subtitle-tutor/server/test/translate-lines.test.js`,
  `subtitle-tutor/e2e/tests/overlay.spec.js` (update the expected request body)

**Interfaces:**
- Produces: `translate-check.js` exports
  - `suspects(sources: string[], translations: string[], from: 'en'|'ru', to: 'en'|'ru'): number[]` —
    indices whose translation is empty, too long, too short, lost a number, or near-duplicates a neighbour.
  - `checkOne(source: string, translation: string, from, to): string|null` — the reason
    (`'empty'|'long'|'short'|'numbers'`) or null. Used by Task 2 for sentences.
- Produces: `router.translateLines({ lines, before = [], after = [], from, to, signal })` →
  `{ result: string[], provider, fallback, unsure: number[] }` (`unsure`: indices that still failed
  the check after the retry).
- Produces: `POST /translate/lines` body `{ lines, from, to, before?: string[], after?: string[] }`
  (old body without before/after still works — the side panel uses it). `POST /translate/reset` →
  `{ ok: true, lines: <number cleared>, sentences: <number cleared> }` (sentences cache comes in
  Task 2; until then 0).
- Produces: `chrome.storage.local.translationsResetAt` (ms timestamp) — written by the panel button,
  watched by content.js (clears its translation Maps) and by the panel (clears its own caches).

- [ ] **Step 1: tests for the check (`translate-check.test.js`)**
  - fixture of ≥40 GOOD pairs, both directions, from the repo's own experiment data
    (`docs/experiment/models/e4b.json`, `12b.json`, `*-t0*.json`: `translate["en>ru"|"ru>en"].input`
    with `.lines`) plus hand-written short ones («Uh-huh.» → «Ага.», "Break a leg!" → «Ни пуха ни
    пера!», «Ну и ладно.» → "Oh well.", "Okay." → «Ладно.»): `suspects` returns `[]` for each pair
    alone and for the batches as a whole.
  - BAD cases, each flagged: the merged answer (source lines A, B, C; translation of A+B on A, of C…
    on B, '' on C) — flags the long one and the empty ones; a translation 2× longer than its line;
    a translation that drops a number present in the source ("over 100 shoes" → без числа);
    two neighbouring translations that repeat each other (the reported 4:39/4:45 case:
    «государственной школой, а не частной или академией, полностью интегрированной в систему
    государственных школ Акрона» on both); an empty one.
- [ ] **Step 2: run, see them fail.** `cd subtitle-tutor/server; node --test test/translate-check.test.js`
- [ ] **Step 3: implement `translate-check.js`.** Starting thresholds (tune only against the fixture,
  report the final values): too long = `tr.length > k·src.length + 15` with k = 1.6 for →ru and 1.5
  for →en; too short = `tr.length < 0.35·src.length − 5`; numbers = every digit group of the source
  occurs in the translation; near-duplicate neighbours = Jaccard ≥ 0.5 over word stems (lowercase,
  letters only, words ≥ 4 letters, first 5 letters), both translations having ≥ 4 such stems, while
  the two SOURCE lines have Jaccard < 0.3 (so a real repeated line is not flagged). Lines with no
  letters ("♪", "[Music]") are never flagged.
- [ ] **Step 4: new line prompt + router.** `prompts.local.translateLines(from, to)`: the user message
  has `Before:` (earlier lines, each `- text` or `- text => translation` when known), `Translate:`
  (`N. text`), `After:` (`- text`). The prompt states: lines are cut by time and may start or end
  mid-sentence; Before/After are context only — never translate them and never move their meaning
  into an answer; translate each numbered line by its own words only; if a line ends mid-sentence,
  its translation ends at the same place even if it sounds unfinished; never merge or skip numbers;
  then `idiomRule(from, to)`; output only `N. translation`, one per number. Keep `temperature: 0`.
  `router.translateLines`: one request; then `suspects(...)`; every suspect line is re-asked ONCE
  alone (Translate: that one line; Before: the previous line with its translation if good; After:
  the next line); a retry that passes replaces the answer; one that fails is returned in `unsure`.
  Retries run one after another (the model serves one request at a time anyway).
- [ ] **Step 5: `/translate/lines`** takes `before`/`after` (≤ 3 each, ≤ 400 chars each). Missing lines
  = not in the cache. If none: answer from the cache. Else the numbered window = from the first to the
  last missing line; cached lines before the window → `Before:` context (with their cached
  translation), after it → `After:`; then the request's own `before`/`after`. `unsure` lines are
  returned but NOT cached. Response stays `{ lines, provider, fallback }` (+ `unsure` indices).
  `POST /translate/reset` clears the line cache.
- [ ] **Step 6: `translate-lines.test.js`** (stub `router`'s model call the way `test/local-only.test.js`
  stubs `lm`): the model sees a cached neighbour as `Before:` context and not as a numbered line; a
  merged answer leads to one retry per suspect line with a single numbered line; an unsure line is not
  cached (the next identical request asks the model again); a good line is cached; reset empties the
  cache; old body without before/after works; RU→EN case included.
- [ ] **Step 7: overlay (`content.js`).** `fetchTranslations`: targets = the first missing line and up
  to 4 after it (as now); `before` = up to 2 lines before the first target (always sent, cached or
  not); `after` = up to 2 lines after the last target. Never store `''`: a line the server returned
  empty or `unsure` is stored with a retry time (`now + 20 s`) and asked again after it (one request
  at a time, as now). Watch `translationsResetAt` in the existing `chrome.storage.onChanged` listener:
  clear `translations` and the retry times, then `renderOverlay()`. `bg-asr.js` passes `before`/`after`.
- [ ] **Step 8: panel button** in the settings block (`#settings`): «Сбросить переводы» / "Reset
  translations", hint «если перевод под субтитрами неверный и не исправляется» / "if a translation
  under the subtitles is wrong and stays wrong". Click → `POST /translate/reset`, then
  `chrome.storage.local.set({ translationsResetAt: Date.now() })`, clear the panel's own `transCache`
  and `lineTranslations`, show the cleared count in one line. Server down → the usual error line.
- [ ] **Step 9:** update `e2e/tests/overlay.spec.js` for the new body (`before`, `after`) and add an
  e2e case: the fake server answers `''` for one line → after 20 s (use a fake clock or make the retry
  delay a constant the test can shorten) the line is asked again; a storage reset makes the overlay
  ask again. Do not run e2e in the sandbox if Chromium cannot start; say so in the report.
- [ ] **Step 10:** `npm test` (all pass), `node --check` on changed files. Proposed commit message in the report.

### Task 2: Sentences from a transcript + `/translate/sentence` (lib + server)

**Files:**
- Create: `subtitle-tutor/extension/lib/sentences.js` (classic script; `globalThis.ST_Sentences`
  and `module.exports`, same pattern as `lib/cues.js`)
- Modify: `subtitle-tutor/server/prompts.js` (`local.translateSentence`), `router.js`
  (`translateSentence`), `server.js` (`/translate/sentence`, `/translate/reset` clears this cache too),
  `subtitle-tutor/extension/manifest.json` (add `lib/sentences.js` before `content.js`)
- Test: `subtitle-tutor/server/test/sentences-lib.test.js`, `subtitle-tutor/server/test/translate-sentence.test.js`

**Interfaces:**
- Consumes: `translate-check.checkOne` (Task 1).
- Produces (`ST_Sentences`):
  - `buildSentences(lines: {start, end?, text}[], { lang: 'en'|'ru' }) → { start, end, text }[]` —
    sorted by start, non-overlapping, times in seconds.
  - `sentenceAt(sentences, t) → index | -1`.
  - `nextToTranslate(sentences, t, isDone: (i) => boolean, horizonSec = 60) → index | -1`.
- Produces: `POST /translate/sentence` body `{ text, from, to, videoId, title?, channel?,
  before?: {text, translation}[] (≤2), after?: string[] (≤1) }` → `{ translation, provider, fallback,
  cached: boolean, unsure: boolean }`. Server cache key `videoId|from>to|text`, at most 3000 entries.
- Produces: `router.translateSentence({ text, from, to, title, channel, before, after, signal })`
  → `{ result: string, provider, fallback, unsure: boolean }`.

- [ ] **Step 1: tests for `buildSentences`** with SYNTHETIC fixtures written for the test (do not copy
  real subtitles into the repo), each in EN and RU:
  - punctuated auto-captions shaped like YouTube JSON3: each line's `end` overlaps the next line's
    start; sentences end mid-line ("…passing math. They'd understand what a" / "triangle is.") →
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
- [ ] **Step 4: `/translate/sentence`** with cache (unsure answers not cached); `/translate/reset`
  also clears it and reports the count. `videoId` is required (else 400), `text` ≤ 600 chars.
- [ ] **Step 5: `translate-sentence.test.js`** (stubbed model): context is in the user message in the
  order above and the title line is present only when given; cache hit on the same videoId+text, miss
  on another videoId; an over-long answer → one retry without Next/Video → unsure not cached; RU→EN case.
- [ ] **Step 6:** `npm test`, `node --check`. Proposed commit message.

### Task 3: Sentence mode on YouTube (yt_main + content + background)

**Files:**
- Modify: `subtitle-tutor/extension/yt_main.js` (new request/reply pair for the spoken-language
  transcript), `subtitle-tutor/extension/content.js` (sentence mode state, prefetch, render),
  `subtitle-tutor/extension/bg-asr.js` (`cs:translate-sentence` → `/translate/sentence`, 28 s timeout)
- Test: `subtitle-tutor/server/test/sentence-mode-lib.test.js` if any pure logic is moved into
  `lib/sentences.js`; `subtitle-tutor/e2e/tests/overlay.spec.js` for the fallback path

**Interfaces:**
- Consumes: `ST_Sentences` (Task 2), `/translate/sentence` (Task 2), line mode (Task 1).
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

### Task 4: Experiment — before/after on E4B and 12B ("open kitchen")

**Files:**
- Create: `docs/experiment/models/translate-context.js`, `docs/experiment/models/fixtures/translate-context.json`,
  report `docs/experiment/models/2026-12-08-translation-context.md` (the controller fills in the numbers
  after running it)

- [ ] **Step 1: fixtures (synthetic, written by you, no real subtitles):** (a) an EN passage of ~12
  Whisper-style lines without punctuation where sentences break mid-line exactly like the reported case
  ("…school however was different it was a fully" / "public school as opposed to private…"); (b) the same
  passage punctuated with overlapping JSON3-like times; (c) a RU passage of ~10 punctuated lines broken
  mid-sentence, and the same RU passage without punctuation; (d) the idiom sets already used in
  `compare-models.js` (`EN`, `RU`).
- [ ] **Step 2: script** `node translate-context.js run <model-key> <out.json>` (model already loaded,
  LM Studio at `http://localhost:1234/v1`, same request shape as `compare-models.js`), scenarios:
  1. `old-lines`: the prompt of commit `df8de10` (`git show df8de10:subtitle-tutor/server/prompts.js`
     into a temp file, loaded like `compare-models.js --prompts`), batches exactly as the old server
     built them (target first, 5 after, cached line dropped);
  2. `new-lines`: the new `translateLines` prompt with Before/After context, through the real
     `router.translateLines` code path with the model call pointed at LM Studio (so the check and the
     retries are part of the result; record how many retries happened);
  3. `sentences`: `buildSentences` on (b)/(c), then `translateSentence` one by one with context, with
     and without the `Video:` line;
  4. idioms in old-lines, new-lines and sentences modes.
  Record raw model output, parsed result, ms per request, retries, unsure. `node translate-context.js
  table <a.json> <b.json>` prints a markdown comparison.
- [ ] **Step 3: timing.** From the fixtures and the measured ms per sentence compute: sentences per
  minute of speech, model seconds per minute of video, and whether 60 s of prefetch keeps ahead at
  1× and 1.5× playback. Print it in the table output.
- [ ] **Step 4:** syntax check; the controller runs it on E4B and 12B and writes the report.

### Task 5: Deferred idea — display and panel (docs only)

**Files:**
- Modify: `docs/ideas/README.md` (add a short pointer) and `subtitle-tutor/HANDOFF.md`
  (section «Отложено»), or a new `docs/ideas/display-and-panel.md` — one place for the text, a pointer
  in the other.

- [ ] **Step 1:** write, in Russian, WITHOUT implementing anything, the owner's decision (text in the
  controller's context file for this task), including the per-language defaults: for Russian videos
  «Оригинал» is off by default, «Перевод» is the user's choice; for English videos «Оригинал» is on;
  both are changed in the panel and remembered per language. Mark the open question (where the
  conversation of Wave C task 12 lives if the panel is only for settings) as "decide before task 12".
  Also add one line to the Wave C plan's task 12 section in `docs/plans/2026-12-06-rework-v2-impl.md`
  pointing at this open question (the file has an uncommitted owner/controller edit about Bug K1 —
  keep it as is).

### Task 6: Publishing the development process ("open kitchen") — repeatable and safe

Owner request (2026-12-08): the README promises that the repo holds the work logs, the task texts for
Codex and for Claude, and Claude's statistics (what may be shared openly). Today the Codex material of
this plan lives only in the git-ignored `.superpowers/sdd/`, and the earlier publication
(`docs/experiment/codex-run/`) was a one-off manual copy. Nothing about the owner's other projects may
leak.

**Files:**
- Create: `docs/experiment/tools/publish-run.js` (Node, no deps), `docs/experiment/tools/publish-run.test.js`,
  synthetic fixtures under `docs/experiment/tools/fixtures/`
- Modify: `docs/experiment/README.md` (a short section «Как публикуется процесс»: what is published, what is
  never published, how it is checked)

**Interfaces:**
- `node publish-run.js collect --plan <sdd-dir> --out <dir> [--subagents <dir> --since <iso> --until <iso>]
  [--session <jsonl>]... --denylist <file> [--repo <root>]`
- `node publish-run.js verify <dir> --denylist <file> [--repo <root>]` → exit 0 clean, 1 with a list
  `file:line: reason` otherwise. `collect` runs `verify` on its own output and fails the same way.

- [ ] **Step 1: collect, Codex side.** Copy from `<sdd-dir>` the text files (`*.md`, `*.txt`, `*.log`,
  `*.diff`, `*.bak` → keep the round number in the name, e.g. `task-1-round1-report.md`) into
  `<out>/codex/`. Never copy PDFs or binaries. Write `<out>/stats.json` and `<out>/stats.md` (Russian)
  with, per Codex run: task, round, model, reasoning effort and CLI version (from the log header),
  `tokens used`, wall time (first/last timestamp in the log, else file mtimes), final status line.
- [ ] **Step 2: collect, Claude side.** From `--subagents <dir>` (Claude Code subagent transcripts
  `agent-*.jsonl` + `agent-*.meta.json`) within `--since/--until`: for each subagent write
  `<out>/claude/NN-<slug>.md` with its description, model, effort if known, token totals (input,
  cache read, cache write, output), number of tool calls, duration, and ONLY its final report (the
  input of its `SubagentHandback` tool call, else its last assistant text). Never copy the prompts'
  surrounding transcript, tool results or file contents. From `--session <jsonl>` (the main session)
  take NUMBERS ONLY: token totals per model, number of assistant turns, first/last timestamp in the
  window. Add both to `stats.md` (a table per side + totals).
- [ ] **Step 3: sanitize** every written file (CRLF → LF first):
  - an exec/command block in a Codex log whose command or output touches a path outside the repo →
    the whole block replaced by «[скрыто при публикации: касалось файлов и путей вне проекта]»;
  - any remaining absolute path outside `--repo` (Windows `X:\…`, `X:/…`, Git-Bash `/x/…`, `~/`,
    `%USERPROFILE%`, `$HOME`) → «[путь вне проекта]»;
  - e-mail addresses → «[e-mail скрыт]», except GitHub `users.noreply.github.com`;
  - secrets: `sk-…`, `ghp_…`, `github_pat_…`, `xox?-…`, `AKIA…`, `Bearer …`, `-----BEGIN … KEY-----`
    → «[секрет скрыт]»;
  - every line containing a denylist term (case-insensitive, whole-word match for each listed form;
    the list may contain multi-word phrases) → «[скрыто при публикации: не относится к проекту]»;
    inside a log's exec block → the whole block.
- [ ] **Step 4: verify** scans for the same classes (denylist terms, outside paths, e-mails, secrets)
  and fails on any hit. It must not false-positive on ordinary words that merely contain a listed
  term as a substring (test: a term «abc» must not match «abcdef»; a Cyrillic term must not match a
  longer Cyrillic word that starts with it).
- [ ] **Step 5: tests** (`node --test docs/experiment/tools/publish-run.test.js`) with synthetic
  fixtures only: a fake sdd dir (CRLF log with an exec block reading `C:\Users\someone\Downloads`,
  a report with an e-mail and a noreply e-mail, a key-like string), a fake subagent dir (2 agents,
  one outside the time window), a fake session jsonl, a fixture denylist with made-up words
  (Latin and Cyrillic, one two-word phrase). Assert outputs, redactions, stats numbers, verify
  failures on an unsanitized copy, and no false positives.
- [ ] **Step 6: README section.** What gets published (per plan: Codex briefs/prompts/contexts/logs/
  reports/finals, Claude's briefs and review reports, stats), what never does (main session
  transcripts, the owner's private files, the Gemini audit PDF, anything about other projects), and
  that the denylist lives outside git.

**Hard rule for the implementer:** do NOT read, list or search for any real denylist file and do not
look into `~/.claude` or `.superpowers/sdd` real data — only synthetic fixtures. The controller runs it
on real data.

### Task 7: Live regression set on the real model — one command before every owner stop

The main bugs of Tasks 1 and 2 were in the MODEL's behaviour; unit tests and code review passed them, only
a live E4B run caught them. This set is run on the real E4B (and 12B as the yardstick) before every stop
for the owner's live check; the result goes into the living report.

**Files:**
- Create: `docs/experiment/models/live-regression.js`, `docs/experiment/models/fixtures/live-regression.json`,
  `docs/experiment/models/live-regression.test.js` (offline tests of the scoring with canned answers)

**Interfaces:**
- `node live-regression.js run <model-key> <out.json> [--prompts <old-prompts.js>]` → exit 0 when every
  case passes, 1 otherwise; prints a short table. `node live-regression.js table <a.json> [<b.json>]`
  → markdown for the report.

- [ ] **Step 1: cases** (synthetic text written by you, both directions, each with machine-checkable
  criteria: for each target line/sentence `must` = word stems that must appear in its translation and
  `mustNot` = stems that belong to the NEIGHBOUR and must not appear):
  1. «дописывание / склейка»: ≥ 6 Whisper-style lowercase lines without punctuation, sentences broken
     mid-line («… it was a fully» / «public school as opposed to …»), target first in the batch, as the
     old server sent it; also a RU variant;
  2. «утечка Next»: sentence mode, a short target sentence followed by a different next sentence,
     run once with `translation.sentenceNext` forced true in memory and once false (the default); EN and RU;
  3. «контекст Before»: line mode where a context line precedes the targets (the format that shifted
     answers by one on E4B must not come back);
  4. idioms: 4 EN and 4 RU idioms in sentence mode, `mustNot` = literal word-for-word renderings
     (e.g. «без боли», "rolled its eyes" is fine but a literal Russian calque in RU→EN is not).
  Mark each case `regression: true|false` (true = it must pass on E4B with the current code).
- [ ] **Step 2: calibration.** With `--prompts` pointing at `git show df8de10:subtitle-tutor/server/prompts.js`
  and the old batching, case 1 and (with Next on) case 2 must FAIL on the live E4B — this proves the set
  can catch the old bugs. Do this calibration run yourself if LM Studio is reachable from your sandbox
  (do not load/unload models); record the result in the report. Tune the synthetic texts until the old
  code fails and the current code passes; if impossible, say so.
- [ ] **Step 3: real code paths** (`router.translateLines`, `router.translateSentence`, temp
  ST_DATA_DIR, model selection in memory, verify the model actually used — reuse helpers from
  `translate-context.js` instead of copying them).
- [ ] **Step 4:** offline tests of the scoring (canned answers: pass, fail by mustNot, fail by missing
  must, case-insensitive Cyrillic stems). `node --test docs/experiment/models/live-regression.test.js`.
- [ ] **Step 5:** a short section in `docs/experiment/README.md`: what the set is and when it runs.

Note: the "ru→en under an English line" bug of Task 3 is client logic, not model behaviour; it is
covered by unit tests in Task 3, not here.
