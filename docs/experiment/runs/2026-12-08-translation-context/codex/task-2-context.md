Task 1 is committed (6fcb7c8): line mode with one numbered list (context lines numbered too, the server keeps target numbers), translate-check.js (suspects/checkOne, compactDigits, 'numbers' as retry-only trigger), retry budget in router.translateLines, [путь вне проекта] with a generation counter (currently returns sentences: 0 — make it real in this task).

### Sentence prompt — verified live by the controller on E4B (EN→RU and RU→EN, ~1 s per sentence, no context bleed). Use this system text in prompts.local.translateSentence(from, to):
`You translate ONE sentence of a video's subtitles from ${langName(from)} to ${langName(to)}. The message may give the video, earlier sentences with their translations and the next sentence: they are context only, for pronouns, names and terms. Never translate the context and never move its meaning into your answer. Translate only the text after "Translate:"; if it is a fragment, translate it as a fragment. ` + idiomRule(from, to) + `Output ONLY the translation of that text.`
User message, lines joined with "\n", parts omitted when empty:
`Video: <channel> — <title>` / `Earlier:` then `- <text> => <translation>` per sentence / `Next:` then `- <text>` / `Translate: <text>` (always last).

### Real auto-caption shape (YouTube JSON3, English asr, observed 2026-12-08) — model your synthetic fixtures on it, do not copy real text:
start|end|text, e.g.
276.56|281.20|passing math. They'd understand what a
[строка из ролика скрыта при публикации]
281.20|284.96|>> School, however, was different. It was a
283.36|286.80|fully public school as opposed to
Each event's end is ~2 lines later than the next start (rolling display), so `end` is useless for pause detection on asr tracks: effective end = min(end, next.start). Punctuation is present in current English auto-captions; Whisper output in the overlay may have none (lowercase, no dots).

### Follow-ups from the Task 1 review — do them in this task too (router.js / server.js / content.js / sidepanel.js), with tests:
1. router.translateLines retry deadline: cap at 26 s from the start of translateLines instead of 27.5 s (the overlay's 28 s timer starts earlier in bg-asr).
2. Retry order: retry hard failures (empty, long, short, duplicate) before 'numbers'-only ones.
3. A retry answer that arrives after the deadline but passes the check is used (not discarded) — the time is already spent.
4. content.js: take context neighbours AFTER filtering out no-letter lines (so "♪" does not eat a context slot); trim `translationAttempts` like `translations` (cap 1000).
5. sidepanel.js: show an `unsure` answer in the pane (it is the best available) and cap its re-asks to once per line, like the overlay.
For the sentence endpoint: the same retry deadline logic (one retry only) must respect a 26 s cap too.
