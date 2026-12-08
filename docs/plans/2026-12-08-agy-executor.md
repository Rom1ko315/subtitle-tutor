# Antigravity CLI (`agy`) as a second executor — preparation plan

> Owner decision 2026-12-08: agy joins as a second executor equal to Codex. Its quota returns in 4 days;
> until then only preparation, without slowing the current work. Executed by Codex; reviewed by Claude.

## Findings (controller, 2026-12-08)
- Installed: `agy` 1.5.11 at `%LOCALAPPDATA%\agy\bin\agy.exe`. Print mode `-p/--print`, `--output-format text|json|stream-json`,
  `--print-timeout`, `--sandbox`, `--mode accept-edits|auto|plan`, `--settings <json or file>` (session-only, never saved),
  `--model`, `--effort`, `--log-file`, `--add-dir`, `--disable-slash-commands`; also `--dangerously-skip-permissions` (FORBIDDEN here).
- `agy models` lists Gemini 4 Neon / Carbon / Hydrogen (low…xhigh), orchestrators, and Claude Opus/Sonnet 5.5.
  Owner (2026-12-08): Carbon is strong, roughly at Fable 5.2's level — first candidate for the probe (`gemini-4-carbon-high`).
- Known issue (GitHub google-antigravity/antigravity-cli #76, #318; forum): in print mode without a TTY (pipe, redirect,
  subprocess) stdout can be empty with exit 0, or the process hangs on Windows 11; print mode on Windows may also
  auto-deny shell commands intermittently. Official docs (antigravity.google/docs/cli/headless) do not mention it.
- Sandbox boundaries come from the permissions configuration; per-session settings via `--settings` avoid touching
  the global `~/.gemini/antigravity-cli/settings.json` (must not be changed).

## Global Constraints
- Do not change agy's global settings, do not log in/out, do not run any agy model call now (quota is out; the owner
  runs nothing either). Building and testing the wrapper uses a FAKE agy executable in tests.
- No `--dangerously-skip-permissions`, no flags that disable permissions. Workspace = the project working copy only.
- The same rules as Codex: agy calls no other agents, ≤3 rounds per task, nothing about the owner's other projects in tasks.
- At most two executor runs at the same time in total (Codex + agy) until three are proven not to break the sandbox.

### Task 1: Wrapper, logs, publication support (preparation only)

**Files:** `.superpowers/sdd/bin/agy-task.sh` (git-ignored, like codex-task-tc.sh — create it there),
`docs/experiment/tools/agy-settings.json` (per-session permissions for the wrapper, committed),
`docs/experiment/tools/publish-run.js` + its test (support for agy logs), `docs/experiment/README.md` (one short section).

- [ ] **Docs check.** Read the official Antigravity CLI docs (headless/print mode, permissions, sandbox, settings keys)
  and the two GitHub issues above (network is allowed for reading docs only). Write in the report: the exact
  permission/settings keys that confine file access to the working copy and allow only the commands a task needs
  (`node`, `npm test`, `npm run test:integration`, `npx playwright test`, `git status/diff/log/show` read-only),
  and whether `--sandbox` on Windows really blocks access outside the workspace. Cite the doc URLs.
- [ ] **Wrapper `agy-task.sh N MODEL EFFORT [context-file]`** mirroring `codex-task-tc.sh` (PLAN env var, same brief
  extraction, same task-N-prompt.md / task-N-report.md / task-N-final.txt / task-N-agy.log names in the plan's
  workspace). Runs `agy -p` from the repo root with `--sandbox`, `--settings docs/experiment/tools/agy-settings.json`,
  `--mode accept-edits`, `--model`, `--effort`, `--log-file <workspace>/task-N-agy.log`, `--output-format json`,
  `--print-timeout` (default 60m) and an outer hard timeout. Because stdout may be empty without a TTY, the PROMPT
  requires the agent to write its full report AND its final short message to files (`task-N-report.md`,
  `task-N-final.txt`); the wrapper also saves stdout/stderr to `task-N-agy.stdout.txt` and treats empty stdout as
  normal. If a run hangs, the outer timeout kills the whole process tree (Windows: `taskkill /T /F` on the PID) and
  the wrapper writes `EXIT=timeout`. The prompt text carries the same rules as the Codex template (stay in the repo,
  no git add/commit, no other agents, no dependencies, report checklist).
- [ ] **Dry-run test** with a fake `agy` (a tiny node script put first in PATH by the test) that: (a) prints nothing
  and writes the report files → wrapper succeeds; (b) never exits → wrapper times out and kills it; (c) writes no
  report → wrapper reports the failure clearly. Put the test in `docs/experiment/tools/agy-task.test.js` and make
  it call the wrapper through `bash` (Git Bash is available).
- [ ] **Publication support:** `publish-run.js collect` copies `task-N-agy.log` and `task-N-agy.stdout.txt` like Codex
  logs, sanitized the same way; the agy log format's tool-call blocks (look at the docs or the log format agy writes —
  if unknown, treat every JSON line with a command/path field as a block) are hidden whole when they touch paths
  outside the repo. Tests with a synthetic agy log.
- [ ] **README:** a short section «Antigravity CLI как второй исполнитель» — status «подготовлено, проба после
  сброса лимита», the known issue and the workaround.
- [ ] Run `node --test docs/experiment/tools/agy-task.test.js docs/experiment/tools/publish-run.test.js`.

## Follow-up (controller, 2026-12-08)
- The hang test (fake agy that never exits) must not run inside the Codex sandbox: there `taskkill /T /F` is denied,
  so the fake processes stay alive as the sandbox user and hold their temp dirs. Make the test skip the hang case unless
  `ST_AGY_HANG_TEST=1` (the controller runs it outside the sandbox), and create temp dirs in `os.tmpdir()`, not in the repo.
- Status: wrapper and publication support are in (Task 1); 29/29 tests pass outside the sandbox. The trial call waits
  for the quota reset.
