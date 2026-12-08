### Task 7: Live regression set on the real model — one command before every owner stop

The main bugs of Tasks 1 and 2 were in the MODEL's behaviour; unit tests and code review passed them, only
a live E4B run caught them. This set is run on the real E4B (and 12B as the yardstick) before every stop
for the owner's live check; the result goes into the living report.

**Files:**
- Create: `docs/experiment/models/live-regression.js`, `docs/experiment/models/fixtures/live-regression.json`,
  `docs/experiment/models/live-regression.test.js` (offline tests of the scoring with canned answers)

**Interfaces:**
- `node live-regression.js run <model-key> <out.json> [--prompts <old-prompts.js>]` → exit 0 when every
  case passes, 1 otherwise; prints a short table. `node live-regression.js table <a.json> [<b.json>]`
  → markdown for the report.

- [ ] **Step 1: cases** (synthetic text written by you, both directions, each with machine-checkable
  criteria: for each target line/sentence `must` = word stems that must appear in its translation and
  `mustNot` = stems that belong to the NEIGHBOUR and must not appear):
  1. «дописывание / склейка»: ≥ 6 Whisper-style lowercase lines without punctuation, sentences broken
     mid-line («… it was a fully» / «public school as opposed to …»), target first in the batch, as the
     old server sent it; also a RU variant;
  2. «утечка Next»: sentence mode, a short target sentence followed by a different next sentence,
     run once with `translation.sentenceNext` forced true in memory and once false (the default); EN and RU;
  3. «контекст Before»: line mode where a context line precedes the targets (the format that shifted
     answers by one on E4B must not come back);
  4. idioms: 4 EN and 4 RU idioms in sentence mode, `mustNot` = literal word-for-word renderings
     (e.g. «без боли», "rolled its eyes" is fine but a literal Russian calque in RU→EN is not).
  Mark each case `regression: true|false` (true = it must pass on E4B with the current code).
- [ ] **Step 2: calibration.** With `--prompts` pointing at `git show df8de10:subtitle-tutor/server/prompts.js`
  and the old batching, case 1 and (with Next on) case 2 must FAIL on the live E4B — this proves the set
  can catch the old bugs. Do this calibration run yourself if LM Studio is reachable from your sandbox
  (do not load/unload models); record the result in the report. Tune the synthetic texts until the old
  code fails and the current code passes; if impossible, say so.
- [ ] **Step 3: real code paths** (`router.translateLines`, `router.translateSentence`, temp
  ST_DATA_DIR, model selection in memory, verify the model actually used — reuse helpers from
  `translate-context.js` instead of copying them).
- [ ] **Step 4:** offline tests of the scoring (canned answers: pass, fail by mustNot, fail by missing
  must, case-insensitive Cyrillic stems). `node --test docs/experiment/models/live-regression.test.js`.
- [ ] **Step 5:** a short section in `docs/experiment/README.md`: what the set is and when it runs.

Note: the "ru→en under an English line" bug of Task 3 is client logic, not model behaviour; it is
covered by unit tests in Task 3, not here.
