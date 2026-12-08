### Task 1: Project docs, stable extension id, CORS

Spec: rework plan step 0 (docs, `allowedExtensionIds`).

1. `subtitle-tutor/CLAUDE.md` — add at the top a section «Цель v2» (in Russian): personal tool for the
   comprehensible-input method (roadmap §1); the 8 anti-boredom rules copied from roadmap §4 verbatim;
   rules «Распознавание только локально (Whisper)», «Чистка, перевод, словарь — только локальная
   Gemma; Claude для распознавания и чистки текста не используется», «Разбор и разговор — локальная
   модель LM Studio (по умолчанию gemma-4-12b-it-qat)», «Сначала выключать, потом удалять»,
   «Данные не трогать». Update the «Команды → Тесты» lines to the new test commands
   (`node --test test/`, `npm run test:integration`). Keep the rest.
2. `subtitle-tutor/HANDOFF.md` — new top section «Текущая цель (v2)»: 5–10 lines: goal, link to
   `../subtitle-tutor-rework-plan.md`, `../docs/plans/2026-12-06-rework-v2-impl.md`, owner decisions
   list (copy from this plan). Move the entire old content under a heading «История (v1, до 2026-12)»
   unchanged.
3. Repo-root `AGENTS.md` (for Codex): 10–15 lines: read `subtitle-tutor/CLAUDE.md` first; branch
   `rework-v2`; test commands; global constraints summary (point to this plan's Global constraints).
4. Stable extension id: generate an RSA-2048 key pair with node `crypto`, put the base64 DER
   (SPKI) public key into `extension/manifest.json` as `"key"`. Compute the id (sha256 of the DER
   public key, first 32 hex chars, each hex digit 0–f mapped to a–p). Do NOT commit the private key
   (it is not needed; discard it). Put the id into `server/config.json → server.allowedExtensionIds`.
   Write the id into `CLAUDE.md` («ID расширения: …»).
5. Add a tiny unit test `server/test/cors.test.js`: require the CORS check (extract the origin check
   from `server.js` into a small exported function `isAllowedOrigin(origin, cfg)` in a new file
   `server/cors.js`, used by `server.js`), assert: no origin → allowed; the configured id → allowed;
   another `chrome-extension://` id → rejected; `https://evil.com` → rejected.
   Also add `"test": "node --test test/"` to `server/package.json` (replace the old smoke script).

Acceptance: `node --test test/` passes; `node --check` on changed JS; manifest is valid JSON with
`key`; computed id printed in the report and equal in config and CLAUDE.md.

