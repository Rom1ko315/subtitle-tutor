You are implementing Task 7b of the plan docs/plans/2026-12-06-rework-v2-impl.md, in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-7b-brief.md
2. In that plan file (docs/plans/2026-12-06-rework-v2-impl.md): the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
## Task 7b (+K1) is implemented in the working tree on wave-c (uncommitted). FIX ROUND 2 of max 3 after a review by Fable 5.2. Do not start over; keep everything else. Tests: 252 unit, 27 e2e, 6 integration pass now — keep them green.

M1 (important): the direct path must respect the spoken language. If the video's spoken language (audioLang / the track chooseTrack picks) is not English, do NOT take an English track for a blind mark's text or for `alt_text` of a Whisper mark (that would be a dub). Only a track in the spoken language may fill a mark. Send `lang` with the PATCH fill and with alt; the server stores the track language with the filled text (add `text_lang` / `alt_lang` columns the same guarded way if no suitable column exists). Test with a Russian-audio video that has `en asr` (dub) + `ru asr`.
M2 (important): «alt_text differs» = differs in meaning, not in characters: compare case-folded text with punctuation removed and whitespace collapsed; if one is contained in the other, or in prev+cue+next of the other side, they are the SAME (no alt_text). Tests with case/punctuation differences, a YouTube 4-word chunk inside a Whisper sentence (same), and a genuinely different line (different).
M3 (important, needed for the C1 measurement): the diag record `mark-late-text` gets `reason` (`ok|no_track|empty|no_cue|changed|timeout|wrong_lang|flag_off`) and `mark` (`none|asr`) next to `source` (`reuse|direct|player|none`); record once per mark, not per cache hit repeat (a mark id/clientId in the record). Queue the diag POST in the existing offline mark queue or drop it silently — do not block marks.
M4 (important): do not cache a failed, thrown, empty or timed-out direct read for the tab's lifetime: cache only successful reads; a failed read may be retried by a later mark after 60 s (per videoId).
M5 (important, controller decision, reversible): a mark made up to 2 s after a cue ended (in the pause right after the phrase) takes that cue and its neighbours (prev/next). Implement in the pure helper in lib/cues.js (`markTranscriptContext`) with a `graceSec = 2` parameter; tests at 0.4 s, 1.9 s (cue taken) and 2.5 s (nothing).
Minor:
m1: a mark during a pending shared read waits for that read instead of fetching the same track again; a translation-held track in the spoken language is reused.
m2: evict `markCaptionReads` per videoId on navigation (keep at most 3 videos).
m3: PATCH accepts base `source` only `youtube-late`.
Run npm test (server). E2E only if Chromium runs in your sandbox. Report section "Fix round".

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
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-06-rework-v2-impl\task-7b-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
