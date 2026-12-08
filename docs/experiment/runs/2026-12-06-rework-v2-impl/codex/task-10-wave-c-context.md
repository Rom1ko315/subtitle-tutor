## Wave C, STREAM 2: Task 10 (reading), in the git worktree `.worktrees/s2` on branch `wave-c-s2` (forked from tag c-7b)

You work ONLY inside this worktree folder. Stream 1 (tasks 8a, 9) runs at the same time in the main working copy on branch `wave-c`; their changes will be merged later. To keep merges clean:
- New logic goes into NEW files: `extension/lib/lang-detect.js`, `extension/lib/reading-sentence.js` (the plan's `lib/sentence.js` is renamed: `lib/sentences.js` already exists for the translation's sentence mode), and a new e2e spec `e2e/tests/reading.spec.js`.
- In shared files (`content.js`, `background.js`, `manifest.json`, `server.js`, `learning/journal.js`, `learning/marks.js`, `config.json`, `i18n.js`, `e2e/tests/fake-server.js`, `helpers.js`) make small, append-only edits in separate clearly commented blocks; do not reformat or move existing code; do not bump the manifest version (only add the new lib files to the content_scripts list, right before content.js).
- Do not touch: pool / review code, `sidepanel.js` (stream 1 owns the panel this round), translation code.

Read the Wave C section of docs/plans/2026-12-06-rework-v2-impl.md INCLUDING both «Overrides of 2026-12-08» blocks, and Task 10.
Notes:
- The 7b code (marks get late text) is already in this branch; a reading mark is a different kind and must not trigger the 7b late-text lookup.
- `config.journal.excludeSites` default as in the plan; the owner edits it.
- Reading marks carry `kind:'reading'`, `term` (selection ≤ 80 chars), `text` (sentence ≤ 400), url, title, lang, and `videoId` when made on a video page.
- Russian pages are not counted as reading (English input only); the lang heuristic must be tested on EN, RU and mixed samples.
- Tests per plan + the e2e in reading.spec.js (selection in a comment-like block + Alt+M → reading mark; no selection → video mark; existing marks e2e stays green).
Run npm test in subtitle-tutor/server of THIS worktree, and e2e if Chromium runs in your sandbox. The controller tags `c-10`.
