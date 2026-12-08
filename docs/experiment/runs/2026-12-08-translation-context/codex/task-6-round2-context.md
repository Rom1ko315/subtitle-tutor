## Task 6 round 1 is in the working tree (uncommitted). This is round 2: an EXTENSION requested by the owner.
Owner (2026-12-08): Claude's logs should also be in git, in a separate folder; raw sessions cannot be published, so at least the process: what was decided, what was done, how, why.

Add to docs/experiment/tools/publish-run.js a command:
`node publish-run.js timeline --session <main-session.jsonl> --since <iso> --until <iso> --out <file.md> --denylist <file> [--repo <root>]`
It writes a Russian-headed markdown timeline of the main Claude Code session, in order, with local time (HH:MM):
- **Владелец:** the owner's typed messages only (type "user" entries whose content is plain text typed by the user, including mid-turn messages surfaced to the model). EXCLUDE: tool results, `<system-reminder>` blocks (strip them if embedded), task/agent notifications, hook output, `<local-command-*>` / `<command-*>` blocks, skill bodies injected as user messages ("Base directory for this skill:"), and any `<pasted_content …>` tag wrappers — keep the pasted TEXT itself but drop the tags and their ids.
- **Claude:** the assistant's visible text blocks only (never thinking/reasoning blocks, never redacted thinking).
- **Действие:** one line per tool call: the tool name + its human description: Bash/PowerShell `description`; Agent `description` + model + effort; Skill name; Edit/Write/Read → path relative to the repo if inside it, else «[путь вне проекта]»; MCP browser tools → tool name + URL host only (no query strings); other tools → name only. Never tool inputs' bodies (commands, file contents, prompts) and never tool results.
- Then the same sanitize step and the verify gate as for collect (denylist, outside paths, e-mails, secrets). Also drop any line that contains the text of a CLAUDE.md or MEMORY.md injection if it slipped through (pattern: lines starting with "Contents of " … "CLAUDE.md" / "MEMORY.md").
Tests with a synthetic session jsonl that contains each excluded kind (system reminder inside a user message, tool_result, notification, thinking block, skill body, local-command, pasted_content with an id, an Edit outside the repo, a browser navigate with a query string, an e-mail, a denylisted made-up word) and assert only the allowed parts remain.
Update the README section: Claude's folder `docs/experiment/claude/<plan>/` holds `timeline.md` (auto, sanitized) and `decisions.md` (written by Claude: decisions, alternatives, reasons), plus the reviewer reports from `collect`.
Do NOT read real session files or the real denylist; synthetic fixtures only. Run node --test docs/experiment/tools/publish-run.test.js and node --check.

## Also in this round (from an external review of the plan; the sanitizer is the last barrier before a public repo):
S1. `node publish-run.js scan --denylist <file> [--repo <root>] [--range <a>..<b>] [--staged] [--tree]`:
  - `--range`: scan the full patches of every commit in the range (`git log -p <range>`), reporting `commit:file:line: reason`;
  - `--staged`: scan `git diff --cached`;
  - `--tree`: scan every tracked + untracked-not-ignored text file (skip binaries/PDF);
  - the same classes as verify (denylist terms with UNICODE-aware whole-word matching — note: plain `grep -w` treats Cyrillic as non-word characters, so a term like «абв» falsely matches «абвгд»; your matcher must not), outside paths, e-mails (except users.noreply.github.com), secrets;
  - fail (exit 1) also if any tracked file's name contains "denylist" or if the denylist file path itself is tracked.
S2. `node publish-run.js install-hook --denylist <file>` writes a local `.git/hooks/pre-push` (not committed) that runs `scan --range <remote>/<branch>..HEAD --tree` (use the pre-push stdin refs; for a new remote branch scan from the merge-base with the default branch) and blocks the push on failure. Make it idempotent and keep any existing hook content by chaining it. Test the generated hook text (do not install it in your sandbox; .git is read-only there).
S3. A test that proves the gate can fail: a synthetic committed-like patch and a synthetic tree containing a planted denylisted word, a planted outside path and a planted e-mail → scan reports all three; the same content without them → clean. Also the Cyrillic false-positive case above.
S4. README section: the order before any push — `collect` → `verify` → `scan --tree --staged` → commit → `scan --range origin/main..HEAD` → push (the hook repeats it).
