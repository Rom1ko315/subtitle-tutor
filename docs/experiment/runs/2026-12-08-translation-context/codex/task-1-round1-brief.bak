### Task 1: Line mode — context lines, the answer check, retry, reset (server + overlay + panel)

**Files:**
- Create: `subtitle-tutor/server/translate-check.js`
- Modify: `subtitle-tutor/server/prompts.js` (`local.translateLines`), `subtitle-tutor/server/router.js`
  (`translateLines`), `subtitle-tutor/server/server.js` (`[путь вне проекта]`, new `[путь вне проекта]`)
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
- Produces: `POST [путь вне проекта]` body `{ lines, from, to, before?: string[], after?: string[] }`
  (old body without before/after still works — the side panel uses it). `POST [путь вне проекта]` →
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
- [ ] **Step 5: `[путь вне проекта]`** takes `before`/`after` (≤ 3 each, ≤ 400 chars each). Missing lines
  = not in the cache. If none: answer from the cache. Else the numbered window = from the first to the
  last missing line; cached lines before the window → `Before:` context (with their cached
  translation), after it → `After:`; then the request's own `before`/`after`. `unsure` lines are
  returned but NOT cached. Response stays `{ lines, provider, fallback }` (+ `unsure` indices).
  `POST [путь вне проекта]` clears the line cache.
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
  under the subtitles is wrong and stays wrong". Click → `POST [путь вне проекта]`, then
  `chrome.storage.local.set({ translationsResetAt: Date.now() })`, clear the panel's own `transCache`
  and `lineTranslations`, show the cleared count in one line. Server down → the usual error line.
- [ ] **Step 9:** update `e2e/tests/overlay.spec.js` for the new body (`before`, `after`) and add an
  e2e case: the fake server answers `''` for one line → after 20 s (use a fake clock or make the retry
  delay a constant the test can shorten) the line is asked again; a storage reset makes the overlay
  ask again. Do not run e2e in the sandbox if Chromium cannot start; say so in the report.
- [ ] **Step 10:** `npm test` (all pass), `node --check` on changed files. Proposed commit message in the report.

