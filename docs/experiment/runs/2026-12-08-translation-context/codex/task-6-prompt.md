You are implementing Task 6 of the plan docs/plans/2026-12-08-translation-context.md, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-6-brief.md
2. In that plan file (docs/plans/2026-12-08-translation-context.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Task 6 rounds 1–2 are in the working tree (uncommitted). This is round 3 of 3 (the LAST): a security review found leaks. The tool is the last barrier before a PUBLIC repo — fail closed everywhere. Keep what works; fix all items; add a test for each (synthetic fixtures only; never read real denylists, [путь вне проекта] or real .superpowers data). Another Codex run edits subtitle-tutor/server/ in parallel — do not touch subtitle-tutor/.

Critical:
P1. `timeline`: the owner-text extraction must be an ALLOWLIST, not a tag blocklist. Keep only plain typed text; drop the content of ANY `<tag>…</tag>` block whose tag name is not in a short allowlist of formatting tags (none needed — when in doubt drop), including `bash-input`, `bash-stdout`, `bash-stderr`, `ide_selection`, `ide_opened_file`, `user-prompt-submit-hook`, `*-hook*`, nested and unclosed tags (an unclosed tag drops the rest of the message). Keep `pasted_content` TEXT (owner's pasted text) but drop its tags/ids. Drop any line starting with "Contents of " AND everything after it up to the next blank-line-separated block that is clearly the owner's own text — simplest safe rule: if a message contains "Contents of " followed by a path ending in CLAUDE.md or MEMORY.md, drop the whole message and put «[скрыто: служебная вставка]».
P2. Denylist matching must also catch terms inside identifiers: snake_case (`term_db`, `my_term`), camelCase/PascalCase (`myTermLoader`, `TermClient`), kebab (`term-tools`), dotted (`term.config`), and multi-word phrases split by `_`, `-`, newline or several spaces. Implement by also scanning a normalized copy of each line: split camelCase boundaries, replace `_ - .` and newlines with spaces, then whole-word match. Strip zero-width characters and soft hyphens before matching. Keep the existing no-false-positive rule: «абв» must not match «абвгд», "term" must not match "terminal" — unless the identifier boundary is camelCase/underscore (then "termLoader" matches, "terminal" does not).

Important:
P3. E-mails: allow `*@users.noreply.github.com` and [e-mail скрыт]` (Co-Authored-By trailer). Everything else is flagged.
P4. Fail closed on an empty or comment-only denylist (exit 1 with a clear message) in every command.
P5. Codex log exec blocks: a block is hidden entirely when the command or the output contains a relative path that leaves the repo (`..` segments resolving outside `--repo`, `Get-ChildItem ..`, `cd ..` beyond root), any absolute path outside the repo, or a denylisted term. The block ends only at the next real block header of the Codex log format (look at the fixture log format; an output line that is exactly `codex` or `user` must NOT end the block unless it is followed by the header pattern).
P6. More path forms: `[путь вне проекта]`, `[путь вне проекта]`, `[путь вне проекта]`, `[путь вне проекта]`, any `[путь вне проекта]` / `[путь вне проекта]`, rooted paths without a drive (`[путь вне проекта]`, `[путь вне проекта]`), `[путь вне проекта]`, paths inside URLs (`https://host/[путь вне проекта]`). Unquoted paths with spaces: redact up to the end of the path-like run (until a quote, `)`, `]`, `>`, `|` or end of line when the run started with a drive/UNC prefix).
[скрыто при публикации: не относится к проекту]
P8. `scan`: decode UTF-16LE/BE (BOM or NUL-interleaved heuristics) before matching; binaries and PDFs are NOT skipped silently — `--tree`/`--range` FAIL on any binary or PDF unless its path is in an explicit allowlist file `docs/experiment/tools/publish-binary-allowlist.txt` (create it, with the repo's legitimate binaries: e2e media fixtures, server test fixtures — list what `git ls-files` shows as binary today); scan annotated tag messages (`git for-each-ref refs/tags` + `git cat-file tag`) in `--range` mode; scan author/committer names and e-mails of commits in the range.
P9. `collect`: skip (and report) any file whose name starts with `private-`, any path containing a `private` folder segment, and refuse to run if `--plan` is inside `.superpowers/private`. On a final verify failure, delete what it wrote to the output folder.

Minor:
P10. The "denylist" tracked-file check: any tracked path whose any segment matches /deny-?list|secret/i fails `scan`.
P11. Nested system-reminder blocks never leak their tail (covered by P1's allowlist approach; add the test).

Tests: one per item (positive case caught, negative case not caught). Run node --test docs/experiment/tools/publish-run.test.js and node --check. Update the README section briefly (binary allowlist, fail-closed rules). Report section "Round 3".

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-6-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
