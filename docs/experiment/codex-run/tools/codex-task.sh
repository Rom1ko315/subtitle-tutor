#!/usr/bin/env bash
# Usage: codex-task.sh N MODEL EFFORT [EXTRA_CONTEXT_FILE]
set -euo pipefail
ROOT=/c/Users/adm/Desktop/subTutorV2
WS=$ROOT/.superpowers/sdd/2026-12-06-rework-v2-impl
S=/c/Users/adm/.claude/plugins/cache/claude-plugins-official/superpowers/7.0.2/skills/subagent-driven-development
N=$1; MODEL=$2; EFFORT=$3; EXTRA=${4:-}
cd "$ROOT"
BRIEF=$(bash $S/scripts/task-brief docs/plans/2026-12-06-rework-v2-impl.md "$N")
REPORT=$WS/task-$N-report.md
PROMPT=$WS/task-$N-prompt.md
{
cat <<P
You are implementing Task $N of the Subtitle Tutor v2 rework, in the git repo at C:\Users\adm\Desktop\subTutorV2 (branch rework-v2, project in subtitle-tutor/).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): $(cygpath -w "$BRIEF")
2. Global constraints: section "Global constraints" and "Owner decisions" of docs\plans\2026-12-06-rework-v2-impl.md (read ONLY those two sections, not other tasks).
3. subtitle-tutor\CLAUDE.md (project conventions).

P
if [ -n "$EXTRA" ]; then echo "## Context from earlier tasks / controller rulings"; cat "$EXTRA"; echo; fi
cat <<P
## How to work
- Implement EVERY numbered/bulleted requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs (use temp dirs in tests).
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.

## Report
Write the full report to $(cygpath -w "$REPORT") containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
P
} > "$PROMPT"
echo "BRIEF=$BRIEF"; echo "PROMPT=$PROMPT"
git rev-parse HEAD > $WS/task-$N-base.txt
codex exec -C "C:/Users/adm/Desktop/subTutorV2" -m "$MODEL" -c "model_reasoning_effort=\"$EFFORT\"" -s workspace-write -c sandbox_workspace_write.network_access=true -o "$(cygpath -w $WS/task-$N-final.txt)" - < "$PROMPT" > $WS/task-$N-codex.log 2>&1
echo "EXIT=$?"
cat $WS/task-$N-final.txt
