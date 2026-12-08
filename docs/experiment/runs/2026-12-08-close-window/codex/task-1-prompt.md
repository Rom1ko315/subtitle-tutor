You are implementing Task 1 of the plan docs/plans/2026-12-08-close-window.md, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-close-window\task-1-brief.md
2. In that plan file (docs/plans/2026-12-08-close-window.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Task 1 is implemented in the working tree (uncommitted) and was verified live: closing the console unloads only the model our server loaded (0.7 s), a pre-loaded model stays. This is a FIX ROUND (round 2 of max 3) after a review. Do not start over; keep the shutdown path as is. Another task's changes (content.js, lib/sentences.js, sentence tests, docs/experiment/tools) are also uncommitted in the tree — do not touch them.

The ownership rule was applied too widely. Controller decision (owner's principle «touch only what we started» is about AUTOMATIC actions; explicit user actions keep working):
K1. AUTOMATIC actions act only on owned models: shutdown (done), idle unload, the economy profile in resources.js, a model switch between roles. When the economy profile wants to free memory but the loaded model is not ours, do not unload; expose the reason so the panel shows one line (i18n ru+en): «модель загружена не нами — не выгружаю» / "the model was loaded outside Subtitle Tutor — not unloading". Log it once per state change, not every monitor tick; avoid an extra discover() per tick if the state is unchanged.
K2. EXPLICIT user actions act on any model, as before this task: `POST [путь вне проекта]` (panel «Выгрузить») unloads the loaded model(s) of our roles even if not owned; `POST [путь вне проекта]` / the panel's confirmed reload of a pre-loaded model with another context works again (unload + load; the newly loaded model becomes owned). The profile-change path (server.js ~215) is automatic: it must not unload a pre-loaded model; it logs one line and keeps it.
K3. Tests for K1/K2 (economy with a pre-loaded model keeps it and reports the reason; explicit unload of a pre-loaded model works; confirmed reload of a pre-loaded model works and the result is owned; profile change keeps a pre-loaded model). Keep all existing close-window tests green.
K4. In the plan file's spirit, add a short comment above the ownership code explaining automatic vs explicit.
Run npm test and node --check. Report section "Fix round".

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-close-window\task-1-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
