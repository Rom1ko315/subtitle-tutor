# Closing the server window unloads our model — Implementation Plan

> Executed by Codex CLI; the controller (Claude) reviews, tests outside the sandbox and commits.

**Goal:** when the owner closes the server console with the X (or Ctrl+C), the server unloads from
LM Studio only the model(s) it loaded itself, then exits. One-button install/start stays deferred.

**Owner decision 2026-12-08:** do it now as a separate small task; check the fact first.

## Findings (verified live by the controller on 2026-12-08)

- `start.bat` in its own console → the server loaded `gemma-4-e4b-it-qat` itself (`lms load … -c 8192`).
  WM_CLOSE on the console window (what the X does) → the server died with NO «shutting down» line
  in its log, and the model stayed loaded in LM Studio (`lms ps`), with no TTL since `--ttl` was
  dropped. The Whisper and TTS Python workers did die with it (Windows job object).
- `server.js shutdown()` handles only SIGINT/SIGTERM (and IPC disconnect), and even then does NOT
  unload the model, although the comment in `lmstudio.js prepare()` says it is unloaded on shutdown.
- On Windows, closing the console delivers SIGHUP to Node, and Windows kills the process a few
  seconds later. `lms.exe` is attached to the dying console, so the unload must go through LM
  Studio's REST API: `POST http://localhost:1234/api/v1/models/unload {"instance_id": "<id>"}`
  (exists; returns model_not_found for an unknown id).
- `log.js` writes with async `fs.appendFile`, so the last lines are lost when the process is killed.

## Global Constraints

- Branch `diag-memory`; no push, no merge; do not touch `rework-v2`.
- Unload ONLY what this server loaded. A model that was already loaded in LM Studio before the server
  loaded it is never unloaded by us (the owner may use LM Studio for other things too).
- Never use `lms unload --all`; never `lms.exe` in the shutdown path.
- Do not change global LM Studio settings. No new dependencies. `node:test` only.
- Do not refactor `prepare()` beyond what the tracking needs; Wave C work will touch nearby code later.

### Task 1: Track our loads, unload them on every way the server stops

**Files:** `subtitle-tutor/server/lmstudio.js`, `subtitle-tutor/server/server.js`,
`subtitle-tutor/server/log.js`, tests `subtitle-tutor/server/test/close-window.test.js`.

- [ ] **lmstudio.js — ownership.** After a successful `lms load` in `prepare()`, re-discover and
  record the instance id(s) of that model key as owned (`state.owned: Map<key, instanceIds[]>`). A
  model that was already loaded (no load by us) is not owned. When we unload a model ourselves
  (switch, reload, idle unload), drop it from `owned`. Fix the misleading comment in `prepare()`.
- [ ] **lmstudio.js — `unloadOwned({ timeoutMs = 3000 } = {}) → Promise<{unloaded: string[], failed: string[]}>`**:
  POST `${apiRoot()}/api/v1/models/unload` with `{instance_id}` for every owned instance, in
  parallel, each with `AbortSignal.timeout(timeoutMs)`; `model_not_found` counts as done; never
  throws; logs one line per model. Does not use `lms.exe`.
- [ ] **server.js — shutdown.** One idempotent async `shutdown(reason)`: log `shutting down (<reason>)`,
  stop whisper / tts / resources / diag as today, `await lmstudio.unloadOwned({ timeoutMs: 3000 })`,
  log the result, then `process.exit(0)`. A hard `process.exit(0)` fallback after 4.5 s total.
  Handlers: `SIGINT`, `SIGTERM`, `SIGHUP` (console closed on Windows), `SIGBREAK` (Ctrl+Break), IPC
  `disconnect`. A second signal during shutdown does nothing.
- [ ] **log.js** — writes become synchronous (`fs.appendFileSync`) so the shutdown lines survive the kill.
- [ ] **Tests** (`close-window.test.js`, stubbed `fetch`/`runLms`, temp dirs): a model loaded by
  `prepare()` is owned, a pre-loaded one is not; a switch/idle unload removes ownership;
  `unloadOwned` posts each owned instance id to `/api/v1/models/unload`, treats model_not_found as
  done, returns within the timeout when LM Studio hangs and never throws; `shutdown` is idempotent,
  calls `unloadOwned` once, exits even if `unloadOwned` hangs (inject the exit and timers);
  the SIGHUP and SIGBREAK handlers are registered when `server.js` runs as main (spawn it with a
  temp data dir and `ST_SKIP_AUTOTUNE=1`, send SIGHUP where the platform allows, or assert via an
  exported registration function).
- [ ] `npm test`, `node --check`. The controller repeats the live check (console + WM_CLOSE →
  log shows the shutdown lines and `lms ps` no longer lists our model; a model loaded before the
  server started stays loaded).
