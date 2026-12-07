# Task 1 — Project docs, stable extension ID, CORS

Status: BLOCKED on the commit. The implementation and verification are complete on `rework-v2`.

Computed Chrome extension ID: `kpamggeaafblehkjokfphbglobgbgbgm`.

## Requirement checklist

- [x] 1. Add the Russian «Цель v2» section at the top and describe the personal comprehensible-input tool — `subtitle-tutor/CLAUDE.md:3`, `subtitle-tutor/CLAUDE.md:5`.
- [x] 1. Copy all eight rules from roadmap §4 verbatim — `subtitle-tutor/CLAUDE.md:9` through line 16.
- [x] 1. Document local Whisper recognition — `subtitle-tutor/CLAUDE.md:18`.
- [x] 1. Document local Gemma cleanup, translation, and dictionary, and the restriction on Claude for recognition and cleanup — `subtitle-tutor/CLAUDE.md:19`.
- [x] 1. Document local LM Studio review and conversation with default `gemma-4-12b-it-qat` — `subtitle-tutor/CLAUDE.md:20`.
- [x] 1. Document «Сначала выключать, потом удалять» — `subtitle-tutor/CLAUDE.md:21`.
- [x] 1. Document «Данные не трогать» — `subtitle-tutor/CLAUDE.md:22`.
- [x] 1. Document `node --test test/` and `npm run test:integration`; verified that the other original text matches HEAD — `subtitle-tutor/CLAUDE.md:37`.
- [x] 2. Add a ten-line «Текущая цель (v2)» section with the goal and both requested plan links — `subtitle-tutor/HANDOFF.md:1`, `subtitle-tutor/HANDOFF.md:3`, `subtitle-tutor/HANDOFF.md:4`.
- [x] 2. Copy the five owner decisions from the implementation plan, reflowing line breaks — `subtitle-tutor/HANDOFF.md:6` through line 10.
- [x] 2. Move the entire old handoff under «История (v1, до 2026-12)»; verified that the historical text matches HEAD — `subtitle-tutor/HANDOFF.md:12`, `subtitle-tutor/HANDOFF.md:14`.
- [x] 3. Add a twelve-line root Codex guide that directs readers to CLAUDE.md first and specifies `rework-v2` — `AGENTS.md:1`, `AGENTS.md:3`, `AGENTS.md:4`.
- [x] 3. List the unit and integration test commands — `AGENTS.md:5`, `AGENTS.md:6`.
- [x] 3. Summarize the global constraints and link directly to the plan section — `AGENTS.md:7` through line 12.
- [x] 4. Generate the RSA-2048 pair using Node crypto and store the base64 DER SPKI public key in valid manifest JSON — `subtitle-tutor/extension/manifest.json:5`.
- [x] 4. Compute the ID via SHA-256 of DER, the first 32 hex digits, and the 0–f to a–p mapping — input at `subtitle-tutor/extension/manifest.json:5`, result at `subtitle-tutor/server/config.json:5` and above.
- [x] 4. Keep the private key in memory only for the generation process — the manifest contains the verified SPKI public key at `subtitle-tutor/extension/manifest.json:5`.
- [x] 4. Record the ID in `server.allowedExtensionIds` and in «ID расширения» — `subtitle-tutor/server/config.json:5`, `subtitle-tutor/CLAUDE.md:24`.
- [x] 5. Export `isAllowedOrigin(origin, cfg)` from the new CORS module and call it in the server middleware — `subtitle-tutor/server/cors.js:3`, `subtitle-tutor/server/cors.js:10`, `subtitle-tutor/server/server.js:36`.
- [x] 5. Test that a request without an origin passes — `subtitle-tutor/server/test/cors.test.js:11`.
- [x] 5. Test that the configured extension origin passes — `subtitle-tutor/server/test/cors.test.js:15`.
- [x] 5. Test that another valid Chrome extension origin is rejected — `subtitle-tutor/server/test/cors.test.js:19`.
- [x] 5. Test that `https://evil.com` is rejected — `subtitle-tutor/server/test/cors.test.js:24`.
- [x] 5. Replace the old npm smoke script with `"test": "node --test test/"` — `subtitle-tutor/server/package.json:11`.
- [x] Acceptance. Run `node --test test/` successfully, with the directory entry point loading top-level unit test files — `subtitle-tutor/server/test/index.js:6`, results below.
- [x] Acceptance. Run `node --check` on all changed JS — the four commands and results are below.
- [x] Acceptance. Parse the manifest and verify the computed ID against config, CLAUDE.md, and this report — `subtitle-tutor/extension/manifest.json:5`, `subtitle-tutor/server/config.json:5`, `subtitle-tutor/CLAUDE.md:24`.
- [ ] Delivery. Commit on `rework-v2` with the requested co-author trailer. Git staging failed because the workspace makes `.git` read-only.

## Tests

Commands from `subtitle-tutor/server`:

| Command | Result |
| --- | --- |
| `node --test test/` (initial) | 0 passed, 1 runner failure. Node 24.20.0 could not resolve the directory. |
| `node --test 'test/*.test.js'` | 5 passed, 0 failed, 0 skipped. |
| `node --test test/` (final) | 5 passed, 0 failed, 0 skipped. |
| `node --check server.js` | Exit 0. |
| `node --check cors.js` | Exit 0. |
| `node --check test/cors.test.js` | Exit 0. |
| `node --check test/index.js` | Exit 0. |

From the repo root, a stdin verification script invoked with `node -` passed. It parsed the three JSON files, checked canonical base64 and the RSA-2048 SPKI key, independently recomputed the ID, confirmed the loopback host and npm test script, and compared the docs against the source rules, decisions, and original texts from `git show`. `git diff --check` passed.

## Files changed and commits

- `AGENTS.md`
- `subtitle-tutor/CLAUDE.md`
- `subtitle-tutor/HANDOFF.md`
- `subtitle-tutor/extension/manifest.json`
- `subtitle-tutor/server/config.json`
- `subtitle-tutor/server/cors.js`
- `subtitle-tutor/server/package.json`
- `subtitle-tutor/server/server.js`
- `subtitle-tutor/server/test/cors.test.js`
- `subtitle-tutor/server/test/index.js`
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-1-report.md` (ignored workspace report)

No new commit. Branch HEAD remains `520ae71` — «План реализации v2 для исполнителя (Codex)». Git returned `fatal: Unable to create 'C:/Users/adm/Desktop/subTutorV2/.git/index.lock': Permission denied` during staging.

Pending commit subject: `Document Subtitle Tutor v2 and restrict CORS to its stable extension ID`.

Co-Authored-By: Codex <noreply@openai.com>

## Concerns and browser verification

- In Chrome, load the unpacked extension and confirm `chrome://extensions` shows `kpamggeaafblehkjokfphbglobgbgbgm`. Reload it and verify a normal extension request to the local server. The real browser check remains pending.
- The allowlist rejects extension origins when it is empty or missing. A fifth unit test covers that behavior.
- The test directory entry point preserves the exact required command on Node 24.20.0 and loads top-level unit files in one process. The direct glob command retains Node's per-file isolation. [Node.js test runner documentation](https://nodejs.org/download/release/v24.20.0/docs/api/test.html)
- The integration command is documented. This checkout has no integration npm script or integration tests, and Task 1 unit checks use only the static JSON config and the pure origin function.
