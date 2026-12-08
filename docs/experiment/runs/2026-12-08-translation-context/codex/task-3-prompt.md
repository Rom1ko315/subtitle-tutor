You are implementing Task 3 of the plan docs/plans/2026-12-08-translation-context.md, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-3-brief.md
2. In that plan file (docs/plans/2026-12-08-translation-context.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Task 3 is committed. This is the LAST allowed round (3 of 3): three small fixes from a re-check by Fable 5.2. Touch only extension/lib/sentences.js, extension/content.js and their tests. Others run in parallel in docs/experiment/ — do not touch it.
R1 (regression): «Это было в 1990 г. Потом всё изменилось.» and «Весит 5 г. Потом…» must be TWO sentences again (they were at the previous commit). The «г.» rule `г\.(?=\s+\p{Lu})` (sentences.js ~17) must not apply after a number: a number + «г.» + capitalised word = boundary; a number + «г.» + lowercase = not a boundary; «в г. Москве» (no number before) = not a boundary. Tests.
R2: «тыс.», «млн.», «млрд.» are not boundaries only when followed by a lowercase letter or a digit; followed by a capitalised word → boundary («Собрали 5 тыс. Потом ещё.» = two sentences). Tests.
R3: content.js sentence mode — a sentence that already shows a non-empty (unsure) translation must keep it when its retry returns '', fails, or gets a 400: never overwrite a non-empty `done` value with ''. Test (unit-level or e2e, as the existing tests do).
Run npm test (server) and node --check. Report with a "Fix round 3" section.

## How to work
- Implement EVERY requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs, server/tuned.json (use temp dirs in tests).
- Stay inside the repository: do not list or read Desktop, Downloads, [путь вне проекта]
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message (Russian, one line, like the recent ones in git log) in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.
- Do not call other agents or agent CLIs (claude, codex) unless this task text explicitly says so.

## Report
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-3-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
