### Task 6: Publishing the development process ("open kitchen") — repeatable and safe

Owner request (2026-12-08): the README promises that the repo holds the work logs, the task texts for
Codex and for Claude, and Claude's statistics (what may be shared openly). Today the Codex material of
this plan lives only in the git-ignored `.superpowers/sdd/`, and the earlier publication
(`docs/experiment/codex-run/`) was a one-off manual copy. Nothing about the owner's other projects may
leak.

**Files:**
- Create: `docs/experiment/tools/publish-run.js` (Node, no deps), `docs/experiment/tools/publish-run.test.js`,
  synthetic fixtures under `docs/experiment/tools/fixtures/`
- Modify: `docs/experiment/README.md` (a short section «Как публикуется процесс»: what is published, what is
  never published, how it is checked)

**Interfaces:**
- `node publish-run.js collect --plan <sdd-dir> --out <dir> [--subagents <dir> --since <iso> --until <iso>]
  [--session <jsonl>]... --denylist <file> [--repo <root>]`
- `node publish-run.js verify <dir> --denylist <file> [--repo <root>]` → exit 0 clean, 1 with a list
  `file:line: reason` otherwise. `collect` runs `verify` on its own output and fails the same way.

- [ ] **Step 1: collect, Codex side.** Copy from `<sdd-dir>` the text files (`*.md`, `*.txt`, `*.log`,
  `*.diff`, `*.bak` → keep the round number in the name, e.g. `task-1-round1-report.md`) into
  `<out>[путь вне проекта]`. Never copy PDFs or binaries. Write `<out>/stats.json` and `<out>/stats.md` (Russian)
  with, per Codex run: task, round, model, reasoning effort and CLI version (from the log header),
  `tokens used`, wall time (first/last timestamp in the log, else file mtimes), final status line.
- [ ] **Step 2: collect, Claude side.** From `--subagents <dir>` (Claude Code subagent transcripts
  `agent-*.jsonl` + `agent-*.meta.json`) within `--since/--until`: for each subagent write
  `<out>[путь вне проекта]<slug>.md` with its description, model, effort if known, token totals (input,
  cache read, cache write, output), number of tool calls, duration, and ONLY its final report (the
  input of its `SubagentHandback` tool call, else its last assistant text). Never copy the prompts'
  surrounding transcript, tool results or file contents. From `--session <jsonl>` (the main session)
  take NUMBERS ONLY: token totals per model, number of assistant turns, first/last timestamp in the
  window. Add both to `stats.md` (a table per side + totals).
- [ ] **Step 3: sanitize** every written file (CRLF → LF first):
  - an exec/command block in a Codex log whose command or output touches a path outside the repo →
    the whole block replaced by «[скрыто при публикации: касалось файлов и путей вне проекта]»;
  - any remaining absolute path outside `--repo` (Windows `[путь вне проекта]`, `[путь вне проекта]`, Git-Bash `[путь вне проекта]`, `[путь вне проекта]`,
    `[путь вне проекта]`, `[путь вне проекта]`) → «[путь вне проекта]»;
  - e-mail addresses → «[e-mail скрыт]», except GitHub `users.noreply.github.com`;
  - secrets: `sk-…`, `ghp_…`, `github_pat_…`, `xox?-…`, `AKIA…`, `Bearer …`, `-----BEGIN … KEY-----`
    → «[секрет скрыт]»;
  - every line containing a denylist term (case-insensitive, whole-word match for each listed form;
    the list may contain multi-word phrases) → «[скрыто при публикации: не относится к проекту]»;
    inside a log's exec block → the whole block.
- [ ] **Step 4: verify** scans for the same classes (denylist terms, outside paths, e-mails, secrets)
  and fails on any hit. It must not false-positive on ordinary words that merely contain a listed
  term as a substring (test: a term «abc» must not match «abcdef»; a Cyrillic term must not match a
  longer Cyrillic word that starts with it).
- [ ] **Step 5: tests** (`node --test docs/experiment/tools/publish-run.test.js`) with synthetic
  fixtures only: a fake sdd dir (CRLF log with an exec block reading `[путь вне проекта]`,
  a report with an e-mail and a noreply e-mail, a key-like string), a fake subagent dir (2 agents,
  one outside the time window), a fake session jsonl, a fixture denylist with made-up words
  (Latin and Cyrillic, one two-word phrase). Assert outputs, redactions, stats numbers, verify
  failures on an unsanitized copy, and no false positives.
- [ ] **Step 6: README section.** What gets published (per plan: Codex briefs/prompts/contexts/logs/
  reports/finals, Claude's briefs and review reports, stats), what never does (main session
  transcripts, the owner's private files, the Gemini audit PDF, anything about other projects), and
  that the denylist lives outside git.

**Hard rule for the implementer:** do NOT read, list or search for any real denylist file and do not
look into `[путь вне проекта]` or `.superpowers/sdd` real data — only synthetic fixtures. The controller runs it
on real data.

