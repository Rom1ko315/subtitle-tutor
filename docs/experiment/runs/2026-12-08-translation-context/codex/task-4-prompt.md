You are implementing Task 4 of the plan docs\plans\2026-12-08-translation-context.md (overlay translation by Alt+T), in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-4-brief.md
2. In docs\plans\2026-12-08-translation-context.md: the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
State: Tasks 1 and 2 are committed (6fcb7c8, 72609bf). Task 3 (content.js / yt_main.js / bg-asr.js) is being written IN PARALLEL by another run in the same working tree — do NOT edit anything under subtitle-tutor/; only create files under docs/experiment/models/.

Adjustments to the Task 4 brief (controller decisions):
- The sentence request has NO `Next:` context by default (`translation.sentenceNext: false` in server/config.json) because on E4B it made the model translate the next sentence instead of the target. In scenario 3 compare: sentences with Video line, sentences without Video line, AND sentences with Next (flip the flag in memory for that run only, never write config.json) — so the report shows the effect.
- Call the real code paths: `router.translateLines(...)` and `router.translateSentence(...)` with `require('../../../subtitle-tutor/server/router.js')`; LM Studio model selection goes through the server's own `lmstudio.js` which reads `lmstudio.modelMatch` from config/settings: for `run <model-key>` set the in-memory config (require the same config object the server uses, see how settings.js/lmstudio.js read it) so that the given model is used WITHOUT writing any file. Verify at runtime that the model actually used equals the requested key (lmstudio exposes state / the response model) and abort with a clear error otherwise.
- Set ST_DATA_DIR / ST_LEARNING_DB / ST_LOG_DIR to a fresh temp dir before requiring server modules (see server/test/local-only.test.js).
- Old prompt: `git show df8de10:subtitle-tutor/server/prompts.js` into a temp file; old batching = target first + following lines, the line before dropped as cached.
- Fixtures are synthetic (written by you). Each scenario for EN→RU and RU→EN.
- Output JSON keeps raw model output per request, parsed results, ms per request, retries, unsure flags, and the exact system+user text sent.
- `table` prints markdown: per scenario a side-by-side of old vs new, then the timing block (sentences per minute of speech in the fixtures, mean/max ms per sentence, model seconds per minute of video, verdict whether 60 s prefetch keeps ahead at 1× and 1.5×).
- Do not run it against LM Studio yourself unless it is reachable from your sandbox; if it is, a dry run on whatever model is loaded is welcome, but do NOT load/unload models (no lms commands). The controller runs the real E4B/12B runs.
- Do not write the report .md body with invented numbers; create it with the structure and placeholders «заполнит контроллер», in Russian.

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-4-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
