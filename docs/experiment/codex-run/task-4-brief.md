### Task 4: Local-only text tasks + tutor model (step 2)

Spec: rework plan step 2 + owner decision 4.

1. `router.js run()`: for tasks `cleanup`, `translate` (incl. translateLines), `segment`,
   `dictionary`, `summarize`, `proactive`, `chat`, `review` the Claude step is never added when
   `config.claudeEnabled` is false (new top-level config key, default `false`). With
   `claudeEnabled:false` NO task may reach `claude.ask/oneShot`. `cheap` fallbacks stay
   (cleanup → raw lines, segment → by script). Errors propagate as `{error:'local_unavailable'}`
   (HTTP 503) to the panel.
2. Panel: when an endpoint returns `local_unavailable`, show ONE status line (i18n key
   `local_down`: «Локальная модель недоступна: перевод и словарь выключены») instead of chat
   errors; no retries storm (the existing 30 s back-off for translations stays).
3. Settings UI: remove the per-task «Локально / Claude» selects and `#sAllLocal` from the
   rendered settings (hide, keep code paths reachable only if `claudeEnabled` is true).
4. Two local models in `lmstudio.js`: config
   `lmstudio.modelMatch` (existing, default `gemma-4-e4b`) for text tasks and new
   `lmstudio.tutorModelMatch` (default `gemma-4-12b`) for `chat` and `review`. `lm.chat(messages,
   {role:'tutor'|'text', ...})` picks the model by role. Only one of the two is kept loaded: before
   loading the other, unload the current one (`lms unload <key>`), then `lms load <key>` with the
   same ttl logic. Requests pass the exact `model` key. Keep `tuned.json` gpu/context tuning for the
   text model only; the tutor model loads with LM Studio defaults. `GET /status` reports both keys
   and which is loaded.
5. `router.chat()` local branch (`gemmaConversation`) uses role `tutor`.
5a. Insurance switch `config.tutorProvider: "lmstudio" | "claude"` (default `"lmstudio"`): chat and
   review go to Claude only when it is `"claude"` AND `claudeEnabled` is true. Text tasks never.
5b. Gemma 4 thinking (audit): keep `reasoning_effort:'none'`; additionally ignore
   `reasoning_content` in the response and strip leaked reasoning blocks from `content`
   (`<|channel>thought ... <channel|>`, `<think>...</think>`, a leading `thought\n` paragraph) in a
   pure exported function `stripReasoning(text)` with unit tests. Load the tutor model with context
   8192 (`lms load <key> -c 8192`).
6. Verify stream lines stay `clean` and are never sent to cleanup (read `stream-asr.js` /
   `sidepanel.js` cleanup path; add a unit test if the filter is a pure function, otherwise state
   where it is in the report).
7. Tests `server/test/local-only.test.js`: stub `lmstudio` as unreachable and spy `claude.ask`,
   `claude.oneShot`; call `translate`, `translateLines`, `cleanup`, `segment`, `dictionary`, `chat`
   → zero Claude calls; cleanup returns raw lines; others reject with `local_unavailable`.
   A second test proves the spy works: with `claudeEnabled:true` the same `translate` call DOES hit
   the spy (this is the «проверка должна уметь провалиться»).
   Test for model selection: `pickModel` by role with a fake model list containing both keys.

Acceptance: tests pass; with LM Studio stopped, a manual `curl POST /translate` returns 503
`local_unavailable` and the server log has no `claude` line (describe in report; the controller
will run it).

