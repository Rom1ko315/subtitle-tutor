You are implementing Task 7 of the plan docs\plans\2026-12-08-translation-context.md (overlay translation by Alt+T), in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-7-brief.md
2. In docs\plans\2026-12-08-translation-context.md: the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
State: Tasks 1, 2, 5 committed; Task 3 fix round is running in parallel in subtitle-tutor/; Task 6 round 2 runs in parallel in docs/experiment/tools/ and edits docs/experiment/README.md. So for THIS task: do NOT edit docs/experiment/README.md (skip Step 5; put the README text you would add into your report instead) and do not touch subtitle-tutor/ or docs/experiment/tools/.
LM Studio at http://localhost:1234 has gemma-4-e4b-it-qat loaded now. You may call it for the calibration (Step 2) — do NOT load/unload models and do not run lms. 12B is not loaded; the controller runs 12B later.
Reuse helpers from docs/experiment/models/translate-context.js (it is uncommitted but final) — import them, do not copy.
Run node --test docs/experiment/models/live-regression.test.js and the calibration; server npm test is not needed unless you touch server code (you must not).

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-7-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
