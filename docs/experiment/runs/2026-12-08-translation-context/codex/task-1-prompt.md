You are implementing Task 1 of the plan docs\plans\2026-12-08-translation-context.md (overlay translation by Alt+T), in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-1-brief.md
2. In docs\plans\2026-12-08-translation-context.md: the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Task 1 is ALREADY implemented in the working tree (uncommitted). This run is a FIX ROUND.
Do not start over. Read the current diff (`git diff`, plus the new files server/translate-check.js and the two new tests) and apply the fixes below. Keep everything else that works. Update/extend the tests. Write the report as for Task 1, with a section "Fix round" listing F1..F8 with evidence.

### F1 (critical, measured live by the controller): replace the Before/Translate/After format
Live on Gemma E4B the `Before:` / `Translate:` / `After:` format makes the model translate the Before context as answer "1." and shift every answer by one line, in BOTH directions (RU case: answer 1 = translation of the context line; the target's own text lost). The check does not catch it. The controller tested an alternative that works on E4B and 12B:
- ALL lines go to the model as ONE consecutive numbered list "N. text": context lines before, then the target lines, then context lines after. The server keeps only the answers of the target numbers and ignores the context numbers. Context lines are not marked and their translations are NOT included.
- New system prompt (use this text; `idiomRule(from, to)` goes where shown):
  `You translate consecutive subtitle lines of a video from ${langName(from)} to ${langName(to)}. Each input line is "N. text". The lines are cut by time, so a line may start or end in the middle of a sentence. Translate every line on its own number using only the words of that line: if a line ends mid-sentence, its translation ends at the same place, even if it sounds unfinished, and the next line's translation continues from there. Never merge lines, never move words to another number, never skip a number. Keep it short and natural, like real subtitles. ` + idiomRule(from, to) + `Output ONLY lines "N. translation" with the same numbers, one per input line, nothing else.`
- Context sizes: up to 2 lines before and up to 2 lines after the targets (E4B tends to merge the LAST two lines of a batch, so 2 after-lines keep that merge inside the context). content.js sends `after` = up to 2 lines (it already sends 2 before). Server caps the total context at 2 before + 2 after: the nearest ones (cached lines next to the window first, then the request's own before/after).
- A retry of a suspect line = a 3-line numbered list [previous line, target, next line] (whatever exists), answer taken from the target's number.
- Measured results to keep as a regression note in a test comment: with this format E4B answered lines 1–5 of the reported passage with correct boundaries ("…it was a fully" → «…она была полностью», next line «государственной школой…»).

### F2 (important): retry budget, never lose good lines
Retries are sequential and each Gemma call may take up to 20 s; the overlay client times out at 28 s, the panel at 30 s, and an abort currently throws away the good first-pass lines and makes the overlay turn Alt+T off ("local_down").
- At most 3 retries per request AND a total retry budget of 8 s of wall time (measure from the first retry start; do not start a retry after the budget is spent). Lines not retried in time → `unsure`.
- If a retry throws (aborted, timeout, local_busy, local_failed), stop retrying, keep and return the first-pass answers: good ones cached, suspect ones `unsure`. Only a failure of the FIRST call is an error for the client.
- Cached lines inside the window are known: pass them to translateLines so they are neither checked nor retried (their cached value is returned).

### F3 (important): the numbers rule must not flag normal translations
These come back 'numbers' now and must pass: "It costs $1,500." → «1500 долларов»; «Это стоит 1000 рублей.» → "1,000 rubles"; "I have 2 kids." → «двое детей»; "See you at 10 PM." → «в 22:00»; "in the 21st century" → «в XXI веке»; "Since 9/11." → «После 11 сентября.»
- Strip digit-group separators (`,`, space, NBSP, narrow NBSP, `.` followed by exactly 3 digits) on both sides before comparing.
- 'numbers' is a RETRY trigger only: if the retry's answer fails ONLY on numbers, accept it (not unsure). If the first answer fails only on numbers and the retry budget is spent, accept it too.
- Add all six cases above to the GOOD fixture (they must not end up unsure through the full router path either).

### F4 (important): client retry loop and lines without letters
- content.js: count attempts per line key. An `unsure` answer is SHOWN (it is the best available) and asked again at most once, 20 s later; after that it is final for this tab session (until a reset). An empty answer: retried at most 2 times (20 s apart), then final empty. No request while the video is paused just for a retry (a retry waits for playback or for the line being shown again).
- Lines with no letters ("♪", "[Music]", "...") are never sent for translation and count as done with no translation, in content.js (the panel already skips them).

### F5 (minor)
- Restore short English doc comments on `translateLines` (router) and `fetchTranslations` (content.js).
- The panel (sidepanel.js requestTranslations) sends lines in video order but with gaps. Leave its behaviour, but add a one-line comment there that its batches are not always consecutive, so they get no extra context.
- Update e2e tests (`overlay.spec.js`, fake server) for after = 2 lines and the new attempt limits (use the shortened delay constant you already introduced).

### Tests to add (each EN→RU and RU→EN)
- The model input is one numbered list with context lines numbered too; the server returns only target answers; a fake model answer that translates context lines too is mapped correctly (no shift).
- Retry budget: a slow fake model (e.g. 5 s per call via fake timers or an injectable clock) → at most the budget is spent, good first-pass lines are returned and cached, the rest unsure.
- A retry that throws → first-pass answers returned, no error to the client.
- The six number cases pass through checkOne and through the router path.
- content.js-level attempt limits are covered in e2e (or explain precisely why not).

Run `npm test`; e2e cannot run in your sandbox — say so. The controller will rerun the live E4B/12B check.

## How to work
- Implement EVERY requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs, server/tuned.json (use temp dirs in tests).
- Stay inside the repository: do not list or read Desktop, Downloads, [путь вне проекта]
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message (Russian, one line, like the recent ones in git log) in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.

## Report
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-1-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
