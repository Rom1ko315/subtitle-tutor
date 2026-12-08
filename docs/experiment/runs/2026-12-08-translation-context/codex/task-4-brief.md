### Task 4: Experiment — before/after on E4B and 12B ("open kitchen")

**Files:**
- Create: `docs/experiment/models/translate-context.js`, `docs/experiment/models/fixtures/translate-context.json`,
  report `docs/experiment/models/2026-12-08-translation-context.md` (the controller fills in the numbers
  after running it)

- [ ] **Step 1: fixtures (synthetic, written by you, no real subtitles):** (a) an EN passage of ~12
  Whisper-style lines without punctuation where sentences break mid-line exactly like the reported case
  ("…school however was different it was a fully" / "public school as opposed to private…"); (b) the same
  passage punctuated with overlapping JSON3-like times; (c) a RU passage of ~10 punctuated lines broken
  mid-sentence, and the same RU passage without punctuation; (d) the idiom sets already used in
  `compare-models.js` (`EN`, `RU`).
- [ ] **Step 2: script** `node translate-context.js run <model-key> <out.json>` (model already loaded,
  LM Studio at `http://localhost:1234/v1`, same request shape as `compare-models.js`), scenarios:
  1. `old-lines`: the prompt of commit `df8de10` (`git show df8de10:subtitle-tutor/server/prompts.js`
     into a temp file, loaded like `compare-models.js --prompts`), batches exactly as the old server
     built them (target first, 5 after, cached line dropped);
  2. `new-lines`: the new `translateLines` prompt with Before/After context, through the real
     `router.translateLines` code path with the model call pointed at LM Studio (so the check and the
     retries are part of the result; record how many retries happened);
  3. `sentences`: `buildSentences` on (b)/(c), then `translateSentence` one by one with context, with
     and without the `Video:` line;
  4. idioms in old-lines, new-lines and sentences modes.
  Record raw model output, parsed result, ms per request, retries, unsure. `node translate-context.js
  table <a.json> <b.json>` prints a markdown comparison.
- [ ] **Step 3: timing.** From the fixtures and the measured ms per sentence compute: sentences per
  minute of speech, model seconds per minute of video, and whether 60 s of prefetch keeps ahead at
  1× and 1.5× playback. Print it in the table output.
- [ ] **Step 4:** syntax check; the controller runs it on E4B and 12B and writes the report.

