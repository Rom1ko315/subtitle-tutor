# Task 8b (Wave C, stream 1): pool highlight and the «Пул» list, implementer's report

Status: **done**. Every requirement is implemented. Nothing is committed: no git add, commit or other git commands were run.

## Requirements checklist

| Requirement | Where |
|---|---|
| `POST [путь вне проекта] {terms, line}` (plus the batch form `{items:[{terms,line}]}` that the background sends); 400 on a bad body; at most 100 items × 50 terms | `server/server.js:76-90` |
| Table `pool_seen(term_norm, line_hash, day, PK(term_norm, line_hash))`, created by pool.js's own `init` | `server/learning/pool.js:135-137` |
| One count per (term, line hash). The line hash ignores case, spacing and ’ vs '. Only active pool terms count, and unknown or retired terms leave no row. When `seen >= retireAfter` (config `pool.retireAfter`, 8), `retired_at` = now. | `server/learning/pool.js:213-252` (`lineHash`, `seen`), exported at `:254` |
| A retired term is no longer active (the existing `list(true)` filters `retired_at IS NULL`). A re-mark resets `seen`/`retired_at` (8a's `add`). | existing `pool.js` `list` / `add` |
| `extension/lib/pool-match.js`: pure classic UMD (`ST_PoolMatch`). Words and phrases, case-insensitive, Unicode word shapes (same regex as the overlay word buttons), inflections -s/-es/-ies/-ed/-ied/-ing/-'s with stem guards, ’ = ', ё = е. Ranges do not overlap: longest first, then sorted by position. Compiled once per term list. | `extension/lib/pool-match.js:4-46` (tokens/forms), `:48-100` (`compile`→`match`), `:103-127` (`split`, `pieces`) |
| Overlay underline: thin dotted line, `currentColor`, no background, no tooltip, English lines only | `extension/content.js:872` (CSS), `:940-978` (`paintCue` + `poolPieces`), `:1010-1014` (`englishCue`), `:1049` |
| Matching runs only when the line text or the term list changes. On other frames `paintCue` returns early. | `extension/content.js:943-944` |
| Panel transcript underline (English lines only) | `extension/sidepanel.js:1331-1362` (`drawPane`), `:1370-1400` (helpers), CSS `extension/sidepanel.css:87-88` |
| `features.poolHighlight` (default true) and `features.levelUnderline` (new, default false). The old CEFR «new for you» underline is now gated. | `server/config.json:28-29`; background `extension/background.js:231`; level gate `extension/sidepanel.js:1359-1362` |
| The background fetches `GET /pool?active=1` (and `/settings` for the flag) and caches it in `chrome.storage.session`. The cache refreshes every 5 min on demand, retries after 30 s when the server is down, and is forced after a review. | `extension/background.js:216-264`; `bg:pool-refresh` at `:484`; review hook in `extension/review-panel.js:112` and `extension/sidepanel.js:2210` |
| Content scripts get the list only through messaging (`cs:pool-terms` with the version they already hold; the list travels only when it changed). They ask when the overlay is on, at most once per 60 s. | `extension/content.js:751`, `:983-996`; `extension/background.js:476-479` |
| A shown line with a match is reported once per line per page, through the background. The background batches reports in `chrome.storage.session` (flush at 20 entries or on the existing 1-min alarm; `postQueuedJson` retry/drop rules). | `extension/content.js:999-1008`; panel `extension/sidepanel.js:1384-1391`; `extension/background.js:266-302`, `:128`, `:480-483` |
| The manifest loads `lib/pool-match.js` before `content.js` (late injection reuses the same list) | `extension/manifest.json:24` |
| «Пул» list: a `<details>` in the settings, collapsed by default and loaded only when opened. Each row shows the term, «context», a date and «▶». «▶» uses the review's `bg:open-scene`, which relies on `lib/scene.js` (open tab: seek to t−3 s and play; else a new tab). Rows show no counts and no statuses. Retired rows look like the others. | `extension/sidepanel.html:133-137`; `extension/pool-panel.js` (whole file); wiring `extension/sidepanel.js:2212-2213`, `:2270`; CSS `extension/sidepanel.css:204-207` |
| Hint line (ru/en, the number comes from `/settings` `pool.retireAfter`): «Выражения из твоих меток подчёркиваются пунктиром, когда встречаются снова; после 8 встреч перестают.» | `extension/i18n.js:127-128` (ru), `:260-261` (en); `poolRetireAfter` `extension/sidepanel.js:39`, `:1721` |

## Tests

- `cd subtitle-tutor/server; npm test`: **324 tests, 324 pass, 0 fail.**
  - New `test/pool-match.test.js` (10 tests):
    - EN words and phrases
    - inflection (including the guards: «Things/bed/king» do not match «the/be/k»)
    - apostrophes
    - no match inside a word, plus the hyphen and Unicode cases
    - longest match wins and matches never overlap
    - junk and duplicate terms
    - `split` and `pieces`
    - performance
    - manifest order and the default flags
  - **Performance: compiling 2000 terms takes 2.2–4.7 ms. One match takes 6–14 µs per 20-word line on average (limit 2 ms), measured with 2000 runs after warm-up.**
  - `test/pool.test.js` (+2 tests):
    - `[путь вне проекта]` dedupe: same line in another case, spacing or apostrophe; the original term spelling; unknown terms; duplicates inside a batch
    - retirement exactly at 8
    - a retired term is not counted
    - a re-mark through `POST /marks` resets `seen`/`retired_at`; new lines count again
    - malformed bodies return 400
    - the 100-item cap
  - `test/quiet.test.js`: the pinned feature set now includes the 2 new flags (the test was renamed).
- `cd subtitle-tutor/e2e; npx playwright test`: **35 passed, 1 skipped** (the existing `real-server` test, which needs `ST_E2E_REAL=1`). New `tests/pool.spec.js` (4 tests):
  1. An overlay line on video.html shows the underline for «brown fox» and «jumps». The retired «lazy» does not appear. The computed style is `dotted underline`, decoration colour = text colour, transparent background. The line is reported once even after it is shown again (checked via `__stFlushPoolSeen`).
  2. With `features.poolHighlight:false`: no underline, and no `/pool` or `[путь вне проекта]` requests.
  3. The «Пул» list:
     - it is collapsed and the full list is not fetched until opened;
     - the rows show term, context and date, with no «▶» for a row without a url;
     - there are no status or count words;
     - «▶» seeks the open video tab to t−3 and plays.
  4. A finished review refreshes the cached active terms at once; within 5 min a reload uses the cache.
  - I watched every new test fail before writing its implementation. For test 4 I also confirmed it fails with the hook commented out.
  - Test helpers changed:
    - `fake-server.js`: `/pool`, `[путь вне проекта]`, `setFeatures`, `setPool`; requests with query params get `record.query`.
    - `helpers.readOverlay`: new `pool` field (underlined text per match).
- `node --check` passes on all changed classic JS and test files. `sidepanel.js`, `pool-panel.js` and `review-panel.js` were checked as `.mjs` copies in the scratchpad.

## Files changed

New:
- `extension/lib/pool-match.js`
- `extension/pool-panel.js`
- `server/test/pool-match.test.js`
- `e2e/tests/pool.spec.js`

Modified:
- `server/learning/pool.js`
- `server/server.js`
- `server/config.json`
- `server/test/pool.test.js`
- `server/test/quiet.test.js`
- `extension/background.js`
- `extension/content.js`
- `extension/sidepanel.js`
- `extension/sidepanel.html`
- `extension/sidepanel.css`
- `extension/review-panel.js` (one hook line)
- `extension/i18n.js`
- `extension/manifest.json`
- `e2e/tests/fake-server.js`
- `e2e/tests/helpers.js`

Proposed commit message: `Волна C, задача 8b: пул подчёркивается пунктиром в оверлее и панели (только английские строки), [путь вне проекта] со счётом раз на строку и уходом после 8 встреч, список «Пул» в настройках с «▶» к своей сцене; флаги poolHighlight и levelUnderline`

## Concerns / decisions to check

- **Term spelling in `[путь вне проекта]`.** `GET /pool?active=1` returns `{id, term}` (8a), so clients send the pool `term` as returned. The server applies `termNorm` to every incoming term, so both `term` and `term_norm` work.
- **Lines already counted stay counted after a re-mark.** A re-mark resets `seen`/`retired_at` but keeps the old `pool_seen` rows (I deleted nothing). New lines count again; a line that was already counted does not count a second time (tested). If the owner wants a full restart, the fix is a `DELETE FROM pool_seen WHERE term_norm=?` in `add`.
- **The overlay and the panel both report.** Server dedupe by line hash makes the same line count once.
- **Delays.**
  - After the server's 5-min cache refresh, a content script sees new terms within ≤60 s; it asks only while the overlay is on.
  - Right after a review, the panel refreshes at once; open overlays follow within ≤60 s.
  - A term that retires stays underlined until the next refresh (≤5 min).
- **New marks do not refresh the list right away** (the spec says "every 5 min and after a review"). This means a just-marked term is not underlined in its own line at once.
- **Matcher limits.**
  - Hyphenated words are single tokens: «known» does not match inside «well-known».
  - Lines in NFD Unicode are not normalized (offsets must stay valid for rendering).
  - Inflection applies to line words only (term «coming» ≠ line «come»).
- **The panel transcript underline has no e2e test.** The panel only builds a transcript for a tracked video tab, which this harness does not drive. It is covered by the shared `pool-match` unit tests and by the same code path as the overlay.
- **What to check live at C1:**
  1. Mark a word or phrase (or let a review add one).
  2. Wait ≤5 min, or run a review.
  3. Open another English video with the overlay on (Alt+C). The term is underlined with a thin dotted line in the text colour; it should not draw the eye.
  4. Hovering a word still shows the normal underline, and clicking still looks it up.
  5. The panel transcript shows the same underline.
  6. Settings → «Пул» opens only on click, has no counters, and «▶» jumps to the own scene 3 s before.
  7. The old CEFR dotted underline in the panel is gone (`levelUnderline:false`).

## Fix round 1 (Opus code review + Fable scenario review)

I worked in the main copy only. The session's working directory was switched to `.worktrees\s2`, but the brief forbids it, so every path below is absolute into `C:\Users\adm\Desktop\subTutorV2`. For each item I wrote the test first and watched it fail; the exception is item 2, which has no test (see the item). No git commands were run.

1. **Panel click on an underlined word (bug).** The document click handler now uses `e.target.closest('.w')`: `extension/sidepanel.js:2118-2119`.
   - Test: e2e «clicking an underlined word in the panel transcript keeps the dictionary open…». It injects a `.ln` with `.w > span.pool`, clicks the span, and checks that `#dict` stays visible with the meaning. It also checks that `/dictionary` got `brown`.
   - The test failed before the fix: `#dict` was hidden.
2. **The panel reports only the newest line,** not all ≤40 pane lines on each redraw: `extension/sidepanel.js:1356-1357`.
   - There is no automated test. The panel only draws a transcript for a tracked video tab, which the harness cannot drive. **Check live.**
3. **`lineHash` hashes letters and digits only** (lower case, ё→е, everything else stripped): `server/learning/pool.js:218-222`.
   - Test: `pool.test.js`, «POST [путь вне проекта] counts a term once per line, at most twice a day…». The variants «break  a LEG, tonight.», «Break a leg tonight…» and «BREAK A LEG TONIGHT» count 0 after «Break a leg tonight!».
4. **At most 2 encounters per term per calendar day** (`SEEN_PER_DAY`, using `pool_seen.day`): `server/learning/pool.js:224-249`.
   - A third new line on the same day is neither counted nor remembered, so it can count on another day.
   - Same test: the day is moved back with an UPDATE between steps. Retirement still happens at 8, now spread over 5 days.
5. **Vocab words are excluded from highlighting.** The `ACTIVE` condition is `retired_at IS NULL AND origin IS NOT 'vocab'`. It is used by `GET /pool?active=1` and by `seen`: `server/learning/pool.js:208-213`, `:230`.
   - These words stay in the full list. A dictionary click (word mark → `pool.add` origin `dict`) makes them active again.
   - Test: «migrated vocab words stay in the «Пул» list but are highlighted only after a new lookup».
   - `counts()` is unchanged. It is not used outside tests.
6. **«Пул» list: the 100 newest, scrolling box.**
   - `GET /pool?limit=N` (1–500, otherwise 500): `server/server.js:75-78`; `pool.list(active, limit)`: `server/learning/pool.js:211-216`.
   - The panel asks for `/pool?limit=100`: `extension/pool-panel.js:52`.
   - CSS `#poolItems { max-height: 40vh; overflow-y: auto }`: `extension/sidepanel.css:206`.
   - Tests:
     - unit: `limit=100` gives the newest 100; `abc`, `0` and `9999` give 500
     - e2e: query `{limit:'100'}`, computed `overflow-y:auto` and max-height = 40% of the viewport
7. **pool-match tightened** (`extension/lib/pool-match.js`):
   - Inflection now applies only when the base is a term word of ≥4 letters (`MIN_INFLECTED`, `:10`, `:32`, the final filter in `forms`).
   - Stoplist `NOT_INFLECTED` = news, evening, morning, seed, need, feed, indeed (`:9`); these words match only as themselves.
   - Phrases do not cross `.?!…` (`SENTENCE`, the `brk` flag on tokens, `:7`, `:15-22`, `:90`), unless the term itself has a sentence end at that place.
   - New tests: «inflection only for term words of 4+ letters and never for the stoplist» and «a phrase never crosses sentence punctuation». The old inflection test now uses ≥4-letter terms (tidy/plan/skip instead of try/run/use).
8. **A new term is underlined quickly.**
   - Background: `invalidatePoolTerms()` sets `fetchedAt` to 0 after any fetch in flight: `extension/background.js:262-267`.
     - It is called after a successful `cs:dictionary` reply, before the response goes back, so the caller's re-ask sees the new term (`:526-530`).
     - It is also called after `flushMarkQueue` posts a mark with a `term` (`:202-204`).
   - Content: `lookupOverlayWord` resets `poolAskedAt` and re-asks at once: `extension/content.js:1478-1480`.
   - Panel: after a successful `lookup()`, `refreshPoolTerms(true)`: `extension/sidepanel.js:1671-1672`.
   - Tests: e2e «a word looked up in the overlay is underlined within seconds…» (it clicks «quick» in the closed shadow overlay through CDP box coordinates; the overlay shows `['quick','brown fox','jumps']` within 8 s), plus the panel click test (the active list is reloaded after the lookup).
   - The mark-flush path has no separate test.
9. **A re-mark is a clean restart:** `pool.add` deletes that term's `pool_seen` rows inside its savepoint (`server/learning/pool.js:160-161`).
   - Test: the seen test checks `seenRows().length === 0` after a re-mark, and an old line counts again. This replaces the concern «already counted lines stay counted».
10. **Underline thickness** is `text-decoration-thickness: max(1px, .06em)` in the overlay (`extension/content.js:872-875`) and in the panel (`extension/sidepanel.css:88`).
    - Test: the overlay e2e checks that the computed thickness is > 1px. It was exactly 1px before.

Results:
- `npm test`: **327/327 pass**. pool-match takes 7–16 µs per 20-word line with 2000 terms; compiling them takes 2–3 ms.
- Playwright: **37 passed, 1 skipped** (real-server).
- `node --check`: OK; ES modules were checked as `.mjs` copies.

Files touched in this round:
- `server/learning/pool.js`
- `server/server.js`
- `server/test/pool.test.js`
- `server/test/pool-match.test.js`
- `extension/lib/pool-match.js`
- `extension/background.js`
- `extension/content.js`
- `extension/sidepanel.js`
- `extension/sidepanel.css`
- `extension/pool-panel.js`
- `e2e/tests/pool.spec.js`
- `e2e/tests/fake-server.js` (`/dictionary` stub)

Remaining for the live check:
- Item 2, the panel reporting only its newest line.
- If the dictionary call fails, the overlay re-asks before the mark flush may have invalidated the cache. The term then appears with the next ≤60 s ask.
