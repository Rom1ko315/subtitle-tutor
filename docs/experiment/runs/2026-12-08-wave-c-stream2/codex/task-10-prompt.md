You are implementing Task 10 of the plan docs/plans/2026-12-06-rework-v2-impl.md, in the git repo at C:\Users\adm\Desktop\subTutorV2\.worktrees\s2 (branch wave-c-s2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.worktrees\s2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-10-brief.md
2. In that plan file (docs/plans/2026-12-06-rework-v2-impl.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Wave C, STREAM 2: Task 10 (reading), in the git worktree `.worktrees/s2` on branch `wave-c-s2` (forked from tag c-7b)

You work ONLY inside this worktree folder. Stream 1 (tasks 8a, 9) runs at the same time in the main working copy on branch `wave-c`; their changes will be merged later. To keep merges clean:
- New logic goes into NEW files: `extension/lib/lang-detect.js`, `extension/lib/reading-sentence.js` (the plan's `lib/sentence.js` is renamed: `lib/sentences.js` already exists for the translation's sentence mode), and a new e2e spec `e2e/tests/reading.spec.js`.
- In shared files (`content.js`, `background.js`, `manifest.json`, `server.js`, `learning/journal.js`, `learning/marks.js`, `config.json`, `i18n.js`, `e2e/tests/fake-server.js`, `helpers.js`) make small, append-only edits in separate clearly commented blocks; do not reformat or move existing code; do not bump the manifest version (only add the new lib files to the content_scripts list, right before content.js).
- Do not touch: pool / review code, `sidepanel.js` (stream 1 owns the panel this round), translation code.

Read the Wave C section of docs/plans/2026-12-06-rework-v2-impl.md INCLUDING both «Overrides of 2026-12-08» blocks, and Task 10.
Notes:
- The 7b code (marks get late text) is already in this branch; a reading mark is a different kind and must not trigger the 7b late-text lookup.
- `config.journal.excludeSites` default as in the plan; the owner edits it.
- Reading marks carry `kind:'reading'`, `term` (selection ≤ 80 chars), `text` (sentence ≤ 400), url, title, lang, and `videoId` when made on a video page.
- Russian pages are not counted as reading (English input only); the lang heuristic must be tested on EN, RU and mixed samples.
- Tests per plan + the e2e in reading.spec.js (selection in a comment-like block + Alt+M → reading mark; no selection → video mark; existing marks e2e stays green).
Run npm test in subtitle-tutor/server of THIS worktree, and e2e if Chromium runs in your sandbox. The controller tags `c-10`.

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.worktrees\s2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-10-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
