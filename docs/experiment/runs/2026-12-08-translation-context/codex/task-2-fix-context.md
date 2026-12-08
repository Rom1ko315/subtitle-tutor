## Task 2 is ALREADY implemented in the working tree (uncommitted). This run is a FIX ROUND.
Do not start over. Read `git diff` and the new files (extension/lib/sentences.js, server/test/sentences-lib.test.js, translate-sentence.test.js, overlay-translation.test.js) and apply the fixes below; keep everything else. Write the report with a section "Fix round" listing G1..G9 with file:line evidence and the tests added (each EN and RU where it applies). Run npm test.

G1 (important, measured live by the controller on E4B with real subtitles): the `Next:` context leaks. RU sentence «Это одна из гипотез, куда всё движется.» was translated as its NEXT sentence ("But what I don't understand is this."); without Next it was correct ("It is one of the hypotheses to which everything is heading."), and English quality did not change without Next. Decision: by default the sentence request carries NO `Next:` part. Add `translation: { "sentenceNext": false }` to server/config.json (new key only; do not touch other keys) and put `Next:` into the user message only when it is true. The endpoint keeps accepting `after` (ignored while the flag is false). Update tests and the prompt only as far as needed (the system text may keep mentioning "the next sentence"; that is fine). Task 3 (content.js) will not send `after` — do not change content.js for that now.

G2 (important): "punctuated" must not be decided once for the whole transcript (sentences.js ~45,69,126-127). Failing input: unpunctuated lines 0–4 s, a 2 s pause, 6–12 s, plus one line "okay." at 12 s → one sentence 0–12 s across the pause. Rules after the fix:
- a pause ≥ 0.8 s between lines (next.start − effective end) is ALWAYS a sentence boundary, punctuated or not;
- while the sentence being built has no terminal punctuation yet and has reached ≥ 20 words, cut at the next line boundary if the text of that line and the previous 3 lines has no terminal punctuation (local density), otherwise allow up to the punctuated caps (30 EN / 25 RU words, 12 s);
- tests: the failing input above (EN and RU variants) splits at 4 s.

G3: `sentenceAt` follows the plan: inside a sentence (−0.1 s early tolerance) → it; after its end, keep it until the next sentence starts (−0.1 s) if that gap ≤ 1.5 s; if the gap > 1.5 s, keep it only +0.5 s after its end, then −1. Tests for gaps of 0.6, 1.4, 1.6 and 3 s.

G4: zero-length or negative-length sentences (duplicate starts) must not exist: merge their text into the neighbour or give them a positive span; test with duplicate starts.

G5: abbreviations. Not a boundary: «1990г.» without a space before «г.», «XX в.», "ch. 5", "No. 3" (case-insensitive no., ch.). After "U.S." / "a.m." / "p.m." / "etc." followed by a space and a CAPITAL letter → boundary; followed by a lowercase letter or digit → not. Tests for each, both languages where it applies.

G6: collapse all whitespace (newlines included) in `text`, context texts and translations before building the sentence prompt (as translateLines does), so a newline cannot forge a prompt section. Test.

G7: `translateSentence` gets a `claude:` branch like translateLines (`claude.oneShot(sys, user)`), for parity; translation stays local-only by routing as today.

G8: content.js line-mode context neighbours: only lines whose start is within 10 s of the target batch (before and after); test via the existing overlay-translation test style or explain.

G9: server/package.json "engines": "node": ">=20.3" (AbortSignal.any and toSorted need it). README mentions of the Node version: update only if they state 18.

Note for later (no change now): an empty answer for a no-speech source returns '' with unsure:false — Task 3 treats '' as "nothing to show".
