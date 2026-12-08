### Task 1: Track our loads, unload them on every way the server stops

**Files:** `subtitle-tutor/server/lmstudio.js`, `subtitle-tutor/server/server.js`,
`subtitle-tutor/server/log.js`, tests `subtitle-tutor/server/test/close-window.test.js`.

- [ ] **lmstudio.js — ownership.** After a successful `lms load` in `prepare()`, re-discover and
  record the instance id(s) of that model key as owned (`state.owned: Map<key, instanceIds[]>`). A
  model that was already loaded (no load by us) is not owned. When we unload a model ourselves
  (switch, reload, idle unload), drop it from `owned`. Fix the misleading comment in `prepare()`.
- [ ] **lmstudio.js — `unloadOwned({ timeoutMs = 3000 } = {}) → Promise<{unloaded: string[], failed: string[]}>`**:
  POST `${apiRoot()}[путь вне проекта]` with `{instance_id}` for every owned instance, in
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
  `unloadOwned` posts each owned instance id to `[путь вне проекта]`, treats model_not_found as
  done, returns within the timeout when LM Studio hangs and never throws; `shutdown` is idempotent,
  calls `unloadOwned` once, exits even if `unloadOwned` hangs (inject the exit and timers);
  the SIGHUP and SIGBREAK handlers are registered when `server.js` runs as main (spawn it with a
  temp data dir and `ST_SKIP_AUTOTUNE=1`, send SIGHUP where the platform allows, or assert via an
  exported registration function).
- [ ] `npm test`, `node --check`. The controller repeats the live check (console + WM_CLOSE →
  log shows the shutdown lines and `lms ps` no longer lists our model; a model loaded before the
  server started stays loaded).
