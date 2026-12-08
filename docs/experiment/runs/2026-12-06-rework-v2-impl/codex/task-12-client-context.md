## Task 12, CLIENT half (side panel), branch wave-c, main copy — after the server half (merged) and Task D (committed)
Read: docs/plans/2026-12-06-rework-v2-impl.md Task 12 + overrides; decisions #37, #38 in docs/experiment/claude/decisions.md; the server half: server/conversation.js, POST /conversation {message, history≤12, markId?} → {reply, ms}; server/learning/repeat.js: GET [путь вне проекта], POST [путь вне проекта], GET [путь вне проекта]
Build in the side panel (the conversation stays in the panel — owner decision):
1. «Разговор» mode in the existing chat area (a toggle or a separate small section — no panel rebuild): the owner types or speaks; history (≤12 turns) lives only in the panel's memory; closing the panel or leaving the mode ends it (no summary, nothing saved). Optional scene: a «из сцены» choice uses the latest video mark (or the mark chosen from the review) → `markId`.
2. Voice: the recognised text of the owner's turn lands in the input field and is NEVER auto-sent (also in hands-free mode); the owner edits and sends.
3. Replies are shown as text and spoken via the existing English TTS voice if the owner's voice setting is on.
4. The existing «💡 объяснить» stays on the legacy /chat (Russian explanations) — unchanged.
5. «Повторы» on request only (a collapsed section in the panel): GET [путь вне проекта] list (title, «▶» opens the video ~30 s before the first mark via the existing bg:open-scene with t−30; POST [путь вне проекта] before opening). Subtitles are not auto-enabled for a repeat: a one-shot suppress of the per-channel auto-start that does NOT write the channel preference.
6. «Мой прогресс» (learning-panel) shows the repeat journal lines «повтор: было N меток → стало M» (bare numbers).
7. Anti-boredom: no counters, no reminders, no badges; i18n ru+en.
Tests: unit where logic is pure; e2e: conversation round-trip with the fake server (voice text not auto-sent; history not persisted after reopening the panel); repeats list → open → suppress auto-start once.
Rules: test first; npm test + e2e; node --check (ES modules via .mjs); no git; no other agents; no new deps; server/ only tests unless strictly needed (say so).
