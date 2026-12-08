# SDD ledger — plan: C:/Users/adm/Desktop/subTutorV2/docs/plans/2026-12-06-rework-v2-impl.md

Spec: subtitle-tutor-rework-plan.md + subtitle-tutor-roadmap V2 .md (repo root). Executor: Codex CLI (`codex exec`), reviewer: Claude subagents + controller checks.
Branch: rework-v2 (deps .venv/node_modules/models copied from [путь вне проекта]).

## Rulings
- Ruling: work on branch rework-v2 in the main checkout, no worktree — deps live in untracked dirs (4 GB) — cost if wrong: none, branch is isolated.
- Ruling: skip separate zip archive of the backup — pristine copy exists at [путь вне проекта]
- Ruling: subtitle-tutor-steps.md is absent; anti-boredom rules taken from roadmap §4; tutor instruction v0 drafted from roadmap §9 — cost: owner may want to edit server/tutor/review.md.
- Ruling: owner chose local Gemma 12b for review AND conversation → Claude disabled by default (claudeEnabled:false), code kept.
- Ruling: overlay toggle / translate keys = in-page Alt+C / Alt+T + unbound command toggle-subs (Chrome 4-key limit).
- Ruling: pool (Task 8) before review (Task 9) since review writes into the pool.

## Pre-flight scan
| Pair / task | Shared | Finding |
|---|---|---|
| T1/T2 | package.json scripts, test dir | T1 sets test script, T2 adds test:integration — consistent |
| T2/all | paths.js, ST_DATA_DIR | later tasks must use paths.js — add to dispatch context |
| T3/T8 | features flags | T8 adds levelUnderline flag — consistent |
| T4/T9/T12 | lm.chat role tutor | consistent |
| T5/T10 | cs:watch, journal kind | consistent |
| T6/T7 | lib/cues.js, overlay lines | T7 extends cues — consistent |
| T7/T8/T9 | marks.term, pool API | consistent with order 7→8→9 |
| T6/T7 manifest | commands | T6 adds toggle-subs w/o key, T7 swaps seek-forward→mark; 4 suggested keys — consistent |
| each task | self-consistency | no contradictions found |

## Progress
- Ruling: Codex sandbox has read-only .git → Codex leaves changes uncommitted; controller reviews the working-tree diff and commits. Review base = HEAD before dispatch.
Task 1: complete (commits 520ae71..4946273, reviewed by controller; controller replaced test/index.js hack with glob npm scripts). Minor (deferred): CORS now rejects all extensions when allowlist empty (stricter than v1).
Task 2: complete (commit after 4946273, controller re-ran unit 7/7 + integration 4/4 outside sandbox; Whisper 697 ms/6 s wav, first stream line 1.4 s). Note: Codex sandbox cannot run base Python/ffmpeg — integration tests must be re-run by controller.
## Gemini audit (2026-12-06) — verified vs reality
- "работа в main" — FALSE: branch rework-v2 since start.
- ".venv copy breaks" — FALSE in practice: copied venv imports faster_whisper, integration Whisper on CUDA passes (697 ms). pip.exe launchers may point to old path → use `python -m pip` if ever needed.
- "better-sqlite3 ABI" — FALSE: project uses node:sqlite, no native modules.
- "luna low = 0 reasoning" — accepted: luna/low never used for tasks.
- Whisper int8 — already int8_float16 in config.
- ACCEPTED into plan: MV3 SW lifetime (alarms/storage.session/ports), Shadow DOM overlay, Alt+Right fallback (in-page Alt+Right/Alt+M), reasoning strip + 12b ctx 8192, tutorProvider switch, Playwright e2e (owner approved, installed in subtitle-tutor/e2e, Chromium 1255), VRAM check after T4 (controller measures with nvidia-smi).
- Ruling (owner): STOP after Wave B (Tasks 1,2,3,4,5,E1,6,7). Wave C (8–12) not executed.
- Ruling: tag each completed step (step-N-*) for rollback (audit suggestion, cheap).
- Note: `codex exec resume` defaults to read-only sandbox → always pass -c sandbox_mode="workspace-write" -c sandbox_workspace_write.network_access=true. Codex session for T3: 01a24d5a-9ce3-72c3-8644-d184aad6296e.
Task 3: review — spec ✅. Ruling: LOCAL_ONLY_TASKS added early (belongs to T4) — accepted, matches spec step 2; T4 must build on it (claudeEnabled, 503 local_unavailable, panel line). Ruling: LM-mismatch banner hidden in quiet mode — accepted (it is an offer). Fix round 1 dispatched: chat pause actions must work in quiet mode (Important), changeLevel race (Minor), flags-on test (Minor).
Task 3: complete (commit 5f81a86, fix round 1/5 addressed 3/3, controller re-checked tests 14/14). Tag step-1-quiet.
Task 4: review spec ✅. Live controller check: LM down → 503 local_unavailable on translate/dictionary/chat, 0 claude log lines; LM up → tutor chat on gemma-4-12b ctx 8192 (12.7 s cold), switch to e4b for translate (10.5 s), VRAM 10.3 GB (whisper+12b) / 7.5 GB (whisper+e4b). Note: server needs up to ~20 s to notice LM Studio coming back.
- Ruling: segment keeps by-script cheap fallback; positive-spy test via tutor path (text tasks never reach Claude) — both per global constraint.
- Ruling: economy profile / resource guard now blocks local work entirely (no Claude fallback) — accepted, consistent with local-only; tell owner.
- Observation for Wave C (step 11): tutor chat answered half in Russian — conversation prompt must force English replies.
Task 4: fix round 1 dispatched (lock queue/abort/load timeout/local_busy; local_failed vs local_unavailable; ctx undefined; stripReasoning).
- OWNER CHANGE (2026-12-06): single local LLM gemma-4-12b for ALL tasks (text + tutor), no e4b. Keep model fields configurable (modelMatch / tutorModelMatch), simplify switching when both resolve to the same key; ctx 8192, stripReasoning, claudeEnabled:false stay. Re-run live translate/dictionary on warm 12b + VRAM with Whisper. Plan decision 4 updated accordingly. Dispatch as T4 fix round 2 after round 1 finishes.
Task 4: complete (commit ce14532, fix rounds 1+2; live: LM down→503 no claude; single 12b: 1 load -c 8192, 0 unloads, warm translate 0.4 s, dict 2.8 s, chat 3 s, VRAM 10.3 GB w/ Whisper; autotune skips shared model). Scoped re-review running in parallel with T5 (findings → follow-up). Tag step-2-local.
Task 4: scoped re-review — 5/5 ADDRESSED, no new Critical/Important. Minor (deferred): monitor tick waits on model lock during load (bounded 180 s); local_busy triggers 30 s panel back-off.
Task 5: review spec ✅ (Extra: frame-owner election between iframes — accepted, serves correct-frame requirement). Ruling: old practiceTick keeps writing `practice` — old code, disable-don't-delete; brief meant new code only. Fix round 1 dispatched: idempotent item ids (watch_items_seen), yt meta stale after SPA nav, mute transitions prorated + 15 s chunks, retry undelivered seconds, no zero rows. Minor (deferred): ~1 s lost per pause/seek; YouTube iframe embeds on other sites → lang unknown.
Task 5: complete (commit 69f42ed, fix round 1 addressed 5/5, unit 43/43). Ruling: re-review replaced by real-browser e2e in E1 (watch.spec). Tag step-3-watch.
Task E1: complete (commit be35ad4); controller generated en-short.webm (24 s loop) and ran e2e: 2/2 pass (smoke 2.9 s, watch 22.7 s; watch test checks ±2 s, pause and element-mute not counted). Reviewed by controller (small diff).
Task 6: controller checks — unit 54/54, e2e 5/5, integration 4/4, NEW real-server e2e (controller-written, opt-in ST_E2E_REAL=1): Alt+C → real Whisper line over video in 19.5 s cold. Review (opus) spec ✅, no Critical.
- Ruling: overlay shows nothing until Alt+C, incl. author captions — accepted (plan step 4: «в полуфоне субтитры не нужны»; per-channel memory). Owner may revisit.
- Ruling: panel autoAsr default false, webNavigation permission, yt_main readTrack refactor, server reuseInit/409 — accepted extras.
- Fix round 1 dispatched (effort high): session identity = logical video not currentSrc (ads), worker→content asr:stopped resync, YouTube channel key never hostname; minors: Alt+T ru→en, blur word buttons, video-id module.exports, use_dynamic_url, yt_main always replies.
- Minor (deferred): worker queue unbounded in theory; overlay not repositioned on pure layout shifts; line clamp 1 with translation; fullscreen popover rendering needs real check.
Task 6: complete (commit 44d5b74, fix round 1 addressed 8/8; controller: unit 60/60, e2e 7/7, real-server e2e pass). Tag step-4-overlay.
Task 7: controller — unit 69/69, e2e 8/8 (marks.spec asserts text/prev/next, dot, no pause, no navigation). Review spec ✅, no Critical.
- Ruling: top-frame selection "page" mark (Task 10 scope) accepted early — harmless; local-player marks accepted.
- Fix round 1 dispatched: onAsrResult/tabasr videoId drop only when both ids non-empty & differ; in-page Alt+Right intercepted only in owner frame / with selection (+ e2e); try/catch saveMark in /dictionary; capture lag double-correction check + cap capture lines.
- Minor (deferred): real chrome.commands path + dedupe only unit-tested (owner live check); dot position not asserted visually.
Task 7: complete (commit e305864, fix round 1 addressed 4/4; unit 71/71, e2e 10/10). Tag step-5-marks. WAVE B DONE → final whole-branch review.
- OWNER NOTE (2026-12-07): MSE-ahead ASR was verified by the owner personally on HDRezka only; on YouTube it is NOT confirmed. → Live check #1: YouTube MSE audio buffer + Alt+C overlay; also re-check HDRezka (iframe player) with the new overlay. HANDOFF must state this.
FINAL REVIEW (opus): not ready until #1 fixed. Important: (1) ensureInjected misses lib/mark-key.js → content.js dies in pre-existing tabs; (2) audioLang null on single-track YouTube → lang 'unknown', English hours ≈ 0. Minors 3–11 dispatched in ONE fix wave (codex sol high); #12 (marks without overlay on YouTube have no prev/next text) → Wave C note: fill mark text from transcript by videoId+t.
- Ruling: all ledger deferred minors can wait (reviewer triage: none required before use).
- 00:59: Codex usage limit hit during final fix wave (no changes made). Ruling: keep Codex as executor, auto-retry at 03:16 (background sleep) — cost: ~2 h delay; fallback offered to owner: Claude subagent.
Final fix wave: commit 458291c — 11/11 claimed; controller: unit 82/82, integration 4/4, e2e 14/14, real-server e2e pass. Scoped re-review next.
Final fix wave re-review: 11/11 ADDRESSED. New Important: poisoned 4xx mark blocks mark queue. Ruling: load-bearing (marks = core of step 5) → smallest fix dispatched to the same Codex session (drop on 4xx, retry on network/5xx, cap 500, injectContent URL guard) — breaks the "one fix wave" rule deliberately; cost if wrong: one extra small round.
- Deferred minor (from re-review): IPv6 [::1] server URL now gets 403 Host check; videoObserver querySelector per added node; shadow-DOM videos only by 5 s rescan; YouTube asr-lang fallback may pick AI-dub track language.
Final fix round 2: commit e33d04b — 3/3 (controller verified diff; unit 85/85, e2e 15/15 incl. 400→200). Tag wave-b-ready.
- Deferred minor: a 403 (e.g. wrong allowedExtensionIds) also drops queued marks — consider treating 401/403 as retry.

## WAVE C (2026-12-07) — autonomous cycle, stops C1/C2/C3
- OWNER DECISION: Gemini reply accepted as owner decision. Docs commit 8a8711e on main; rework-v2 fast-forwarded; all Wave C work on rework-v2; no push. Run 7b → 8 → 9 (Codex gpt-6.2-sol), full review + unit/integration/e2e + step tags, STOP at C1 with a one-screen checklist.
- PRIVACY RULE: this ledger may be copied to public docs/experiment → no real titles/channels/urls/mark texts here. Raw pilot output only in .superpowers/sdd/private-*.md (never copied).
- Real DB stats (copy, read-only): 5 marks total — video/asr 2, word/asr 3; 0 blind (source none), 0 reviewed. → review pilot needs synthetic marks for meaning / chunks / unclear (+alt_text mismatch).
- Ruling (7b): fill keyed by clientId (PATCH [путь вне проекта], patch entry in the same ordered mark queue) instead of server id — content never learns the server id; ordered queue guarantees the mark exists first.
Task 7b: dispatched (codex gpt-6.2-sol medium, context-7b.md).
- PAUSE (Claude limit 98%): review prompt draft = review-draft.md (this folder, no private data). Pilot script NOT written yet. Next: when 7b Codex finishes → if no budget, commit as WIP on rework-v2 (unreviewed) and checkout main so the owner's working copy = stable main. Then later: review 7b, run unit/integration/e2e, tag step-5b-blind, then Task 8, pilot, Task 9, stop C1.
- OWNER DECISION (Gemini text accepted as owner's): do NOT start Wave C work now (limit). Bring 7b to a logical point: save Codex result as WIP commit on rework-v2 (unreviewed), leave working copy on main for a couple of days of normal use. RESUME: checkout rework-v2 → review WIP 7b (diff vs task-7b-base.txt), run unit/integration/e2e, fix round, tag step-5b-blind → Task 8 → write pilot script (real marks from DB copy + synthetic meaning/chunks/unclear+alt_text; raw output only in .superpowers/sdd/private-review-pilot.md; ledger gets anonymized stats only) using review-draft.md → Task 9 (give the piloted review.md to Codex) → STOP C1 with one-screen checklist (plan, Wave C section).
Task 7b: WIP commit d64e9b3 on rework-v2 (unreviewed; Codex: DONE_WITH_CONCERNS, unit 99/99, e2e not run). Working copy → main.
- Rebased: WIP 7b is now 700fb6f on rework-v2 over main 1765d46 (README «открытая кухня»).
- Rebased again: WIP 7b = 18bf558 over main 38318ce (roadmap renamed to subtitle-tutor-roadmap-v2.md).
