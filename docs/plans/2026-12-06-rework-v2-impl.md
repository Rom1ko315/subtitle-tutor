# Subtitle Tutor v2 — implementation plan (executor: Codex)

Spec (binding): `subtitle-tutor-rework-plan.md` (steps 0–12) and `subtitle-tutor-roadmap-v2.md`
(strategy, anti-boredom rules §4). Repo root: `C:\Users\adm\Desktop\subTutorV2`, project in
`subtitle-tutor/`, branch `rework-v2`.

## Owner decisions (2026-12-06)

1. English input = YouTube audio-track language (from the player response) + an exclusion list of
   channels in config; YouTube category "Music" is excluded automatically.
2. Own subtitles are drawn OVER THE VIDEO by `content.js`. Recognition is started by a hotkey without the
   side panel, off by default, the choice is remembered per channel.
3. Mark hotkey = `Alt+Right` (command `seek-forward` is replaced by `mark`).
4. Review (разбор) and conversation (разговор) run on the LOCAL LM Studio model `gemma-4-12b-it-qat`
   (configurable). UPDATE 2026-12-06 (owner): the SAME `gemma-4-12b-it-qat` also does cleanup /
   translate / dictionary — one LLM + Whisper, no e4b, no model switching (fields stay configurable
   to return a light text model later). Claude is not used by
   default anywhere; `claude.js` stays in the code (disable, don't delete).
5. Storage stays SQLite (`server/data/learning.db`) + Markdown export.

## Global constraints (apply to every task)

- **Disable, don't delete.** Old features (companion mode, assessment, recheck, quiz, eval, proactive)
  are switched off by flags in `server/config.json → features`; their code stays until step 12.
- **Never lose user data.** `learning.db` and `vocab.json` are kept. New tables only via
  `CREATE TABLE IF NOT EXISTS`; no DROP, no destructive ALTER. Old tables are not deleted.
- **Anti-boredom rules (roadmap §4) are product constraints:** zero actions to start; zero mandatory
  actions during input; no popups, no auto-pauses, no offers, no praise, no streaks, no tests/cards.
  The tool never pauses the video by itself.
- **Local only for text work.** Recognition = Whisper only. cleanup / translate / translateLines /
  segment / dictionary never call Claude. If LM Studio is down: raw Whisper text, translation and
  dictionary unavailable, one status line says so.
- **Content scripts never call the server directly** (page-origin CORS). They message
  `background.js`, which calls `http://127.0.0.1:8765`.
- **Testable extension logic:** pure logic for content scripts goes into classic-script files under
  `extension/lib/` that define `globalThis.ST_<Name>` and end with
  `if (typeof module !== 'undefined') module.exports = ...;` — loaded before `content.js` in
  `manifest.json`, required from node tests. No bundler, no new npm dependencies (only `express`
  exists; use node built-ins: `node:test`, `node:assert`, `node:sqlite`).
- **Tests:** `node:test` files in `subtitle-tutor/server/test/*.test.js`, run with
  `cd subtitle-tutor/server; npm test` (= `node --test "test/*.test.js"`). Tests use a temp dir via env
  `ST_DATA_DIR` (and `ST_LEARNING_DB` inside it) and never touch `server/data`, `server/settings.json`
  or `server/logs`. Tests needing GPU/Whisper or LM Studio live in `test/integration/` and are run
  with `npm run test:integration`; they skip (not fail) with a clear message when the dependency
  is down.
- **Conventions** (from `subtitle-tutor/CLAUDE.md`): Windows; `.ps1` with Cyrillic = UTF-8 BOM;
  `.bat` ASCII only; all UI strings via `extension/i18n.js` (ru and en keys together); code
  comments short English; Node ≥18 CommonJS on the server.
- **Server listens on 127.0.0.1 only.** CORS stays restricted to the extension id.
- Each task ends with ONE OR MORE commits on `rework-v2`; never commit `server/data`, `.venv`,
  `node_modules`, `models`, logs. Push to `origin` (public GitHub) only when the owner asks.
- Do not refactor outside the task. `sidepanel.js` is 2000 lines: change only what the task needs.
- **MV3 service worker lifetime** (audit 2026-12-06): `background.js` sleeps after ~30 s idle and
  loses globals. Durable state goes to `chrome.storage.session` / `.local`; periodic work uses
  `chrome.alarms` (min period 30 s), never long `setInterval`/`setTimeout` in the worker. Streams
  from content scripts (MSE fragments, time reports) use a long-lived `chrome.runtime.connect` port.
- **Extension e2e tests** (Playwright, installed in `subtitle-tutor/e2e/`, owner-approved): run with
  `cd subtitle-tutor/e2e; npx playwright test`. They load the unpacked extension into Playwright's
  bundled Chromium (`chromium.launchPersistentContext('', {channel:'chromium', args:[
  '--disable-extensions-except=<ext>', '--load-extension=<ext>']})`) and use LOCAL test pages only
  (never live YouTube). Bundled Chromium has no AAC/H.264: test media is WebM/Opus. If the Codex
  sandbox cannot launch Chromium, write the tests anyway and say so — the controller runs them.

## Waves (owner decision after the Gemini audit, 2026-12-06)

- Wave A = Tasks 1–5 (steps 0–3), Wave B = Tasks E1, 6, 7 (steps 4–5). Execute now, in this order:
  1, 2, 3, 4, 5, E1, 6, 7.
- **STOP after Task 7** for the owner's live check (YouTube, Alt+Right, 1.25×, GPU clocks) and the
  manual review pilot. Tasks 8–12 (Wave C) are NOT executed in this run.
- UPDATE 2026-12-07: the live check of Waves A+B is done. Wave C = Tasks 7b, 8, 9, 10, 11, 12,
  run as an autonomous cycle with stops C1/C2/C3 for live checks (see the Wave C section); the
  manual review pilot is replaced by Claude's automatic one.

---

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

### Task 2: Test isolation + server smoke tests (/health, /transcribe, /stream)

Spec: rework plan step 0 («минимальный тест сервера заново»).

1. Env overrides so tests never touch real data:
   - `ST_DATA_DIR` — replaces every `path.join(__dirname, 'data')` / `'..','data'` in server code
     (claude.js, lmstudio.js, router.js, vocab.js, local/index.js, learning/db.js default) and the
     location of `settings.json` (settings.js writes overrides there when `ST_DATA_DIR` is set;
     otherwise unchanged behaviour: `server/settings.json`). Put the resolution in one helper
     `server/paths.js` (`dataDir()`, `settingsFile()`, `logsDir()`) and use it everywhere.
   - `ST_PORT` — overrides `server.port` at listen time.
   - `ST_LOG_DIR` — overrides `server/logs`.
   Default behaviour without env must stay byte-for-byte the same paths.
2. `server/test/helpers/server.js`: `startServer({env})` spawns `node server.js` with a fresh temp
   `ST_DATA_DIR`, free `ST_PORT`, `ST_LOG_DIR` in temp, waits for `/health` (timeout 60 s), returns
   `{url, stop(), dataDir}`; `stop()` kills the process tree and removes the temp dir.
3. Fixtures in `server/test/fixtures/` (committed, small):
   - `en-short.wav`: ~6–10 s English speech, 16 kHz mono, generated ONCE by a script
     `server/test/fixtures/make-fixtures.js` using the local Piper voice
     `models/piper/en_US-lessac-medium.onnx` through the existing `.venv` python (piper-tts is
     installed) with a fixed sentence, e.g. "The quick brown fox jumps over the lazy dog. We are
     testing the speech recognizer today." Record the exact sentence in the script.
   - `en-short.mp4`: the same audio as fragmented MP4 AAC (ffmpeg:
     `-c:a aac -b:a 64k -f mp4 -movflags frag_keyframe+empty_moov+default_base_moof
     -frag_duration 2000000`), audio only.
   The script is re-runnable; the fixtures are committed so tests don't need Piper.
4. `server/test/integration/smoke.test.js` (skips with a message if CUDA/Whisper fails to start):
   - `GET /health` → 200 and JSON with `ok`.
   - `POST /transcribe` with `en-short.wav` (check `server.js` for the exact content-type /
     query params the route expects) → text contains at least 70% of the fixture's words
     (case/punctuation-insensitive); log the elapsed ms (Whisper speed) to stdout.
   - `/stream/*`: split `en-short.mp4` into the init segment (ftyp+moov) and media fragments
     (moof+mdat pairs) with a tiny MP4 box parser in `test/helpers/mp4.js`; push them through
     `POST /stream/push` exactly the way `extension/sidepanel.js → pushMse` does (same body fields:
     videoId, sb, mime, start, end, init, data — read `pushMse` and `server/stream-asr.js`);
     then call `POST /stream/tick` with `t` advancing from 0 every 1 s until lines arrive
     (timeout 60 s); assert ≥1 line, line times within [0, duration+1], text overlaps fixture
     words ≥50%; then `POST /stream/stop` → ok.
   - `npm run test:integration` = `node --test "test/integration/*.test.js"` (already in package.json).
5. Report the measured Whisper time for `/transcribe` and time-to-first stream line.

Acceptance: `npm test` (unit) passes and doesn't start Whisper; `npm run test:integration` passes
on this machine (RTX A3000, venv present, ffmpeg in PATH); `git status` shows no changes in
`server/data`, `server/settings.json`.

### Task 3: Quiet mode (step 1)

Spec: rework plan step 1. Everything behind flags in `server/config.json → features`:

```json
"features": {
  "companionMode": false,
  "proactive": false,
  "assessment": false,
  "recheck": false,
  "quiz": false,
  "evalTracking": false,
  "dualSubtitles": false
}
```

The panel reads them from `GET /settings` (merged config). Requirements:
- Default panel mode `quiet` (`sidepanel.js DEFAULTS.mode`); if a stored setting says `companion`
  while `features.companionMode` is false → treat as quiet. The 🔔/🔕 button `#btnHush` and
  `#hushChip` are hidden when `companionMode` is false. `/proactive` is never called when
  `features.proactive` is false (also guard server-side: `/proactive` returns `{skipped:true}`).
- No first-run assessment banner, no resume-test banner, no recheck / due / fullTest / change
  banners or 🎉 messages when `assessment`/`recheck` are false (guard in `learning-panel.js
  renderBanners` and server `GET /learning/profile` returns `recheck: null` when recheck is off).
  Level: if there is no profile, the server silently creates a self profile with choice `subs`
  («смотрю с субтитрами») on first `GET /learning/profile`; settings get one select «Мой уровень:
  простое / с субтитрами / без субтитров» that posts `/learning/self` (this is the only level UI).
- `#btnQuiz` hidden and `quiz()` no-op when `quiz` is false.
- `evalTracking` false → the chat system prompt does not contain the `[LEARNER PROFILE]`/`eval`
  instruction (`prompts.learnerSection` not appended), `REPLY_SCHEMA.eval` not requested,
  `passive.recordEval` / `noteUtterance` not called, `levelNote` recheck hints and `REASSESS_RE`
  forced `open_assessment` disabled.
- `dualSubtitles` false → translation lines under each transcript line are off by default (the
  `paneTrans` default becomes off; an explicit user toggle still works). Translate one line on
  click on the line (existing click handler if any; otherwise add: click on `.ln` text with Alt or a
  small «⇄» on hover → `/translate/lines` for that one line, shown under it for 5 s).
- Unit tests (`server/test/quiet.test.js`): prompt built with `evalTracking:false` has no
  `"eval"`/`LEARNER PROFILE`; `/learning/profile` (call the route handler or start the app module
  in-process with a temp DB) returns `recheck:null` and auto-creates the `subs` profile;
  `/proactive` returns skipped.

Acceptance: tests pass; grep shows every old feature still present in code (not deleted).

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

### Task 5: Watch-time journal without the panel (step 3)

Spec: rework plan step 3 + owner decision 1.

Server:
- New table in `learning/db.js`:
  `watch_log(day TEXT, kind TEXT, site TEXT, channel_id TEXT, channel TEXT, video_id TEXT,
  title TEXT, lang TEXT, seconds REAL, PRIMARY KEY(day, kind, site, channel_id, video_id, lang))`
  (`kind` = `video` | `reading`; for non-English rows `video_id` and `title` are stored as `''` —
  only duration and channel). Old `practice` table untouched (and no longer written by new code).
- `POST /journal/watch {items:[{kind, site, channelId, channel, videoId, title, lang, seconds,
  day?}]}` — upsert-add seconds (clamp each item to 0..900); `day` defaults to local date
  (YYYY-MM-DD, local time). Excluded channels: `config.journal.excludeChannels` (array of channel
  ids or names, case-insensitive) → stored with `lang='excluded'`. Music category handled by the
  client (sends `lang:'excluded'`).
- `GET /journal/summary` → `{totalHours, enHours, weekHours, weekEnHours, enShare, weekEnShare,
  byChannel:[{channel, lang, hours}] (last 30 days, top 20)}`; `enShare` = en seconds / all
  non-excluded seconds.
- Unit tests `server/test/journal.test.js` (temp DB): upsert accumulation, clamp, exclusion by
  name and by id, non-English rows stored without video/title, summary math incl. week window.

Extension:
- `yt_main.js`: on every player response (initial + `yt-navigate-finish`) post
  `window.postMessage({__subtitleTutor:'yt-meta', videoId, audioLang, channelId, channel, title,
  category})` — channelId/channel/title/category from `videoDetails` and
  `microformat.playerMicroformatRenderer`; `audioLang` from the existing `audioLang(pr)`
  (fall back to `null`). Independent from the transcript fetch.
- `extension/lib/watch.js` (pure, tested from node): `createWatchAccumulator()` with
  `tick({nowMs, playing, muted, volume, rate, visible})` → adds real elapsed seconds only when
  playing && !muted && volume>0 && rate>0; ignores gaps >5 s between ticks (sleep / throttled
  tabs); `drain()` returns and resets accumulated seconds. Plus `classifyLang(meta, cfg)` →
  `'excluded'` for category `Music` or excluded channel, else normalized 2-letter audio lang, else
  `'unknown'`.
- `content.js`: in the frame owning the main video, every 1 s call `tick` (independent of the
  panel — it must work with the panel closed); every 30 s and on video change/pagehide send
  `{type:'cs:watch', item}` to background. On YouTube use the latest `yt-meta` (top frame) for
  channel/lang; elsewhere `site = location.hostname`, channel = hostname, lang = `<html lang>`
  2-letter or `'unknown'`.
- `background.js`: on `cs:watch` check the sender tab is not muted (`tab.mutedInfo.muted`) → if
  muted drop; append items to a queue in `chrome.storage.session` immediately (the worker may die
  any moment) and flush with `POST /journal/watch` from a `chrome.alarms` alarm every 1 min (add the
  `alarms` permission) and opportunistically when the queue has ≥10 items; on failure keep the
  queue. content.js also flushes on `pause`, `visibilitychange` (hidden) and `pagehide`.
- Panel: a single line at the top of «Мой прогресс» and in the panel footer:
  «Английский: N ч всего · M ч за неделю · доля K%» from `/journal/summary` (refresh every 5 min).
- Node tests `server/test/watch-lib.test.js` for `extension/lib/watch.js` (pause, mute, volume 0,
  gap >5 s ignored, rate 1.25 counts wall-clock seconds, Music excluded, excluded channel).

Acceptance: unit tests pass; manual check left for the owner (video of known length → minute
accuracy; 5-min pause → no time; music channel → not counted).

### Task E1: Playwright harness for the extension

Owner-approved tooling (audit 2026-12-06). Prepares e2e checks for Tasks 5–7.

- `subtitle-tutor/e2e/` already has `package.json` with `@playwright/test` (do not add other deps).
  Add `playwright.config.js` (workers 1, timeout 60 s, testDir `tests`), `tests/helpers.js`:
  `launchWithExtension()` → `{context, sw, extId}` (persistent context in a temp user-data dir,
  `channel:'chromium'`, headless), and a tiny static HTTP server (node `http`) serving
  `e2e/pages/` on a free port for the test.
- `e2e/pages/video.html`: a page with a `<video>` playing a local WebM/Opus file
  `e2e/pages/media/en-short.webm` (generate it from `server/test/fixtures/en-short.wav` with
  ffmpeg in a script `e2e/pages/media/make.js`; commit the small webm) through MediaSource (so
  `mse_tap.js` sees fragments), plus a query flag `?plain=1` for a plain `src=` video.
- `e2e/tests/fake-server.js`: a fake Subtitle Tutor server on 127.0.0.1 (node `http`) that records
  every request (method, path, JSON body) and answers `/health`, `/journal/watch`, `/marks`,
  `/stream/*`, `/translate/lines` with canned JSON. The extension must be pointed at it: add a
  `chrome.storage.local` key `serverUrl` (default `http://127.0.0.1:8765`) read by background.js
  and the panel for the server base URL; tests set it via `sw.evaluate`.
  Make the manifest host permission cover any 127.0.0.1 port (`http://127.0.0.1/*`) and
  `http://localhost/*`.
- One smoke test `tests/smoke.spec.js`: extension service worker starts; the id equals
  `kpamggeaafblehkjokfphbglobgbgbgm`; video.html plays (currentTime advances).
- `tests/watch.spec.js` (covers Task 5 in a real browser): play video.html ~8 s, force a flush
  (expose `globalThis.__stFlushWatch()` in background.js for tests and call it via `sw.evaluate`) →
  fake server got `POST /journal/watch` with seconds within ±2 s of real playing time; pause 5 s
  → flushed seconds don't grow; `video.muted = true` while playing → not counted.
- Document `cd subtitle-tutor/e2e; npx playwright test` in `subtitle-tutor/CLAUDE.md` «Команды».

Acceptance: `npx playwright test` passes (or, if the sandbox cannot start Chromium, the report says
so explicitly and the controller runs it).

### Task 6: Subtitles over the video, recognition without the panel (step 4)

Spec: rework plan step 4 (variant Б) + owner decision 2. Hardest task.

Architecture: **background.js owns stream-ASR sessions per tab**; content.js only forwards MSE
fragments and renders the overlay; the side panel becomes a consumer.

- `background.js` new module `extension/bg-asr.js` (ES module imported by the service worker —
  change manifest background to `"type":"module"` if needed, check that existing code still works):
  `start(tabId, frameId, videoId)`, `stop(tabId)`; receives `cs:mse` fragments from content, queues
  them in order to `POST /stream/push` (move the logic from `sidepanel.js pushMse`), runs
  `/stream/tick` once per second with the video time reported by content (`cs:time {t, paused,
  rate}` every 1 s while ASR is on), and sends new lines to the tab (`{type:'asr:lines', lines,
  ahead, status}`) and broadcasts `asr:lines` for the panel. On tab close/navigation → `stop` +
  `/stream/stop`. Fallback to tab capture is NOT required in this task (panel keeps its own
  fallback).
- Hotkey: new command `toggle-subs` (suggested key none — Chrome allows only 4; document that the
  owner assigns it in `chrome://extensions/shortcuts`) AND an in-page key handler in content.js:
  `Alt+C` toggles own subtitles, `Alt+T` shows the Russian translation of the current line for 5 s
  (via background → `/translate/lines` with neighbours). Do not steal keys when focus is in an
  input/textarea/contenteditable.
- Text source priority for the overlay: (1) YouTube captions from the player response when the
  track is English and NOT auto-generated (`kind !== 'asr'`) — no Whisper needed; (2) stream ASR
  when the user toggled subs on; (3) nothing. Recognition is OFF by default. The on/off choice is
  remembered per channel (`chrome.storage.local subsByChannel[channelKey] = true|false`, channelKey
  = YouTube channelId or hostname) and auto-applied on the next video of that channel.
- Transport: content.js ↔ background over a long-lived port `chrome.runtime.connect({name:'asr'})`
  (fragments, `cs:time`, `asr:lines`); background keeps per-tab ASR state in
  `chrome.storage.session` so a worker restart resumes (re-push init segment on reconnect).
- Overlay lives in a closed-mode **Shadow DOM** host (styles isolated from YouTube), synced strictly
  by `video.currentTime`; on `seeking` the displayed line is cleared and re-selected.
- e2e (`e2e/tests/overlay.spec.js`, fake server returns canned `asr:lines`): Alt+C on video.html →
  `/stream/push` calls arrive; overlay shows the canned line at the right time; at rate 1.25 and
  after a seek back the shown line matches `currentTime`.
- Overlay rendering in content.js (frame with the main video): a positioned div over the video
  (handles fullscreen: attach to `document.fullscreenElement` when it contains the video; resize
  with ResizeObserver), bottom-centred, max 2 lines, readable (white text, dark translucent
  background, font scales with video height), `pointer-events:none` except words (words are
  clickable → dictionary lookup later). Current line = line whose [start−0.1, end+0.25] contains
  the video time (same rule as `highlightPane`). Hidden between lines. Works at playbackRate 1.25.
  Small status dot when ASR is on but no text is ready yet.
  Put the line-selection logic in `extension/lib/cues.js` (pure, node-tested: current line at t,
  neighbours, seek backwards/forwards).
- Side panel: `startStreamAsr` / `streamTick` / `pushMse` call into background (`bg:asr-start`,
  `bg:asr-stop`) and listen to `asr:lines` instead of talking to `/stream/*` themselves, so there is
  ONE session per tab whether the panel is open or not. Panel-open behaviour must stay working
  (transcript pane fills from `asr:lines`).
- content.js must stop requiring `panelActive()` for: MSE forwarding (when bg ASR is on), time
  reports while ASR is on, watch accounting, overlay.
- i18n keys for all new strings.
- Tests: `server/test/cues-lib.test.js` for `lib/cues.js`. Background queue logic (ordering,
  init segment once, re-push after `status:'none'`) in `extension/lib/asr-queue.js` (pure, tested).

Acceptance: unit tests pass; `node --check` / module syntax check on all changed extension files
(copy ES modules to `.mjs` and `node --check`); manifest valid. Real-browser check (sync on a
screen recording, seek, 1.25×) is done by the controller/owner.

### Task 7: Marks (step 5)

Spec: rework plan step 5 + owner decision 3.

- Manifest: command `seek-forward` (Alt+Right) replaced by `mark` with suggested key `Alt+Right`,
  description «Метка / Mark». Background: `mark` → `chrome.tabs.sendMessage(activeTab,
  {type:'mark:make'})` to all frames; the frame that owns the main video (or the top frame for
  page text) answers. If the panel is open it must not swallow the command (panel `onHotkey`:
  `mark` is forwarded the same way, not handled as seek).
- content.js builds the mark: `{kind:'video', t, text, prev, next, source ('youtube'|'asr'|'track'
  |'dom'|'none'), videoId, channelId, channel, title, url, lang}` using the overlay's current
  lines (`lib/cues.js` neighbours; if between lines → the last finished line and the next one).
  If ASR text lags (tab-capture source), use t − `config` lag (store `source` so the review knows).
  If no text at all → mark still saved with empty text (`source:'none'`).
- Confirmation: a dot in the video corner for 1 s (no sound, no pause). Video is never paused.
- Alt+Right conflict (audit): on Windows Chrome's own Alt+Right = «history forward» may win over the
  extension command. Add an in-page keydown fallback in content.js: `Alt+Right` and `Alt+M` →
  `preventDefault()` + `stopPropagation()` + make a mark (skip in inputs/contenteditable; dedupe
  with the command within 300 ms). The owner verifies in real Chrome which path fires.
- e2e (`e2e/tests/marks.spec.js`): on video.html with canned lines, press Alt+M at a known time →
  fake server receives `POST /marks` with the expected text/prev/next; the 1 s dot appears; the
  video keeps playing; the page did not navigate.
- Server: table `marks(id INTEGER PRIMARY KEY, created_at TEXT, kind TEXT, t REAL, text TEXT,
  prev TEXT, next TEXT, source TEXT, video_id TEXT, channel_id TEXT, channel TEXT, title TEXT,
  url TEXT, lang TEXT, term TEXT, reviewed_at TEXT, review_id INTEGER)`;
  `POST /marks` (validate, cap text 500 chars), `GET /marks?unreviewed=1&limit=`.
- Dictionary click (panel `lookup` and overlay word click) also creates a mark
  `{kind:'word', term:word, text:context-line, ...}` — server-side in `/dictionary` when
  `save!==false` (keep the vocab.json write as is).
- Tests: `server/test/marks.test.js` (route validation, storage, unreviewed filter, dictionary →
  mark with a stubbed dictionary provider); `lib/cues.js` neighbour selection for marks between
  lines.

Acceptance: tests pass; manifest has exactly 4 suggested keys (Alt+S, Alt+Left, Alt+Right=mark,
Alt+R).

## Wave C — autonomous cycle with live-check stops C1–C3 (owner decision 2026-12-07)

> **Overrides of 2026-12-08 (owner decisions + Claude's plan, autonomous mode). Where the text below
> disagrees, this block wins.** Journal: `docs/experiment/claude/decisions.md` #16–#20.
> - **Branches:** Wave C runs on branch `wave-c` created from `diag-memory` (which holds the Alt+T
>   translation work). Stream 2 runs in a separate git worktree on `wave-c-s2`. `rework-v2` and the
>   WIP commit `18bf558` stay untouched; 7b is PORTED from `18bf558` (reference only).
> - **Model:** Gemma 4 E4B for everything (`gemma-4-e4b-it-qat`); 12B only as a comparison yardstick.
>   The «one model gemma-4-12b» lines above are outdated.
> - **Scope frozen** until the end of Wave C: K1, 7b, 8, 9, 10, 11, 12 + Task D (display). New ideas
>   only go to `docs/ideas`. One-button install/start and «LM Studio or own llama-server» are after
>   Wave C.
> - **Order.** Stream 1: K1 (e2e only) + 7b → 8a → 9 → 8b → **stop C1**. Stream 2 (worktree, forks
>   after 7b): 10 in parallel with 8a/9; 11 after a rebase onto 8a+9, in parallel with 8b; stream 2
>   merges into `wave-c` only after C1. Then Task D, then 12 → **final stop** (10, 11, 12, D).
>   Never more than two Codex runs at once.
> - **Two stops only:** C1 (K1, 7b, 8, 9 — plus the Alt+T translation work of 2026-12-08) and a final
>   one (10, 11, 12, D). The old C2/C3 merge into the final stop.
> - **Prompt first (9, 12):** Claude tunes the prompt on the real E4B and adds cases to
>   `docs/experiment/models/live-regression.js` before the Codex code task.
> - **Codex quota out:** a Claude subagent writes the task, another reviews it (#16).
> - **Reports and process publication** by script at the stops only.
> - Rename the planned `lib/sentence.js` (Task 10) to `lib/reading-sentence.js`: `lib/sentences.js`
>   already exists (sentence mode of the translation).
>
> **Overrides, part 2 (decisions audit of 2026-12-08, `docs/experiment/owner-decisions.md` «Свод»).**
> - **Owner's viewing history never enters the repo or a published folder.** Real marks, review
>   answers on them and timings live only in `.superpowers/private/` (git-ignored, outside every
>   plan folder that `publish-run.js collect` reads); files there are named `private-*`. Plans,
>   briefs, journals and the experiment reports get anonymised statistics only. Codex briefs never
>   contain real marks.
> - **Restrictions of 2026-12-07 apply to every Wave C task:** no change to global LM Studio settings;
>   nothing about the owner's other projects or other uses of LM Studio (see the local secrets
>   file); Codex stays inside the repo; no refactoring of the server shutdown code beyond its own task.
> - **Temperature:** review (Task 9) 0 — a single structured answer; conversation (Task 12) 0.5.
> - **Process:** at most 3 Codex rounds per task, one level of agent calls, nothing irreversible
>   through a chain; a local tag after each task (`c-7b`, `c-8a`, `c-9`, …), never pushed.
> - **Reports:** the living report is updated during the work; `publish-run.js collect/verify` and
>   the commit of the published process happen at the stops; push only when the owner asks.
> - **Stop message:** one message in Russian, short: done / what to check live (steps, what to see) /
>   owner decisions with a recommendation / what Claude decided itself (link to the journal). This
>   replaces «1-screen checklist».
> - **Old text below that these overrides replace** (stops C2/C3, «branch rework-v2», «one model
>   gemma-4-12b», «Each task ends with commits on rework-v2») is kept for history only; briefs for
>   Codex quote the overrides, not the replaced lines.

Corrected 2026-12-07 from `docs/ideas/` (Astra ideas №…, similar-projects Б…/Г…; Gemini digest
reviewed by Claude Code). Order: 7b, 8, 9, 10, 11, 12.

**Autonomous cycle (owner decision 2026-12-07).** The owner does not read the idea reports and
does no manual pilot; Claude selects ideas, orchestrates Codex, reviews and commits. The owner
only checks live at the stops below and corrects from what they see. The manual review pilot is
replaced by an automatic one run by Claude:
- Before Task 9's prompt is final: count marks by `source` in the real `learning.db` (read-only
  copy in a temp dir) — how many are blind (`none`); run `server/tutor/review.md` against 2–3
  real mark sets via LM Studio and read the answers against the anti-boredom rules (≤3 items,
  no praise, `unclear` used on odd lines, the answer could stop after the first item). Fix the
  prompt, repeat. Real marks, answers and timings contain the owner's viewing history: they stay
  in the git-ignored SDD ledger, never in the repo, logs or commit messages.
- Joint load (Б8, №24): the integration test for the review logs how long LM Studio takes; the
  live check at stop C1 confirms subtitles do not lag while a review runs.

**Stops for the owner's live check** (Claude prepares a 1-screen checklist at each stop; the owner
may answer with plain words, Claude turns them into corrections before the next stop):
- **Stop C1 — after 7b, 8, 9.** YouTube with the overlay OFF: Alt+→ on a phrase → «Разбор» shows
  that line and the reply. «▶ сцена» rewinds ~3 s before, the video keeps playing. A review takes
  acceptable time and subtitles in another tab do not lag meanwhile. A word marked earlier is
  dotted-underlined when it comes up in another video, and it does not distract. Alt+C / Alt+T /
  Alt+→ work with the Russian layout too (Bug K1).
- **Stop C2 — after 10, 11.** Selecting text in a YouTube comment + Alt+→ → it appears in the
  next review; no selection → a normal video mark. 5 minutes on an English article → reading time
  in «Мой прогресс»; a docs site is not counted. Nothing in the journal reads as a grade.
- **Stop C3 — after 12.** «Разговор» from a scene: say an objection, Gemma answers in English as a
  participant; the Whisper text can be fixed before sending; closing ends it with no summary.
  A repeat opens the old video ~30 s before the first mark.

**Wave C rules from the reports (apply to Tasks 7b–12):**
- No counter of unreviewed marks anywhere (panel, badge, journal, export, recommendations).
  A mark never becomes a debt (№12, Г4).
- Mark density and hours are never presented as difficulty or progress verdicts (№27, Г5).
- Recommendations and the conversation never mention missed days, pauses or streaks (№18).
- Doubtful recognition is never explained as if it were certain (№22, Г6).

### Bug K1: hotkeys on the Russian keyboard layout (owner report 2026-12-07, small, do with 7b)

Symptom: Alt+T toggles translation only with the English layout; with the Russian layout
(Alt+Е) nothing happens. Other hotkeys not checked yet — likely the same.

**Status 2026-12-07: not reproduced.** On the owner's recheck Alt+T worked with both layouts.
The Chrome window had focus the first time; the cause is unknown (perhaps focus inside the page
or player, or the layout switch itself). Not critical: do NOT spend time hunting it. Only add the
e2e test below with 7b; reopen if the owner sees it again (note what was clicked/focused).

- Odd part: the in-page handler (content.js ~1117, `KeyC`/`KeyT`/`KeyM`/`ArrowRight`) already
  checks `e.code`, which should not depend on the layout. First reproduce and log `e.code`,
  `e.key`, `e.isTrusted`, `e.altKey` with the Russian layout on YouTube — the key may never
  reach the page, or `routeSubtitleKey` may drop it.
- Alt+S / Alt+← / Alt+→ / Alt+R are Chrome `commands` (manifest.json) — check them too with the
  Russian layout; Chrome's own shortcut matching may behave differently from the page handler.
- Check the panel's handler too (sidepanel.js ~1965, also `e.code`).
- Done when (2026-12-08, e2e only): an e2e test sends `KeyboardEvent` with `code:'KeyT'`,
  `key:'е'` (and the same for C/M) and sees the toggle. ~~every hotkey from the README table works
  with both layouts~~ (replaced: not reproduced, do not hunt).

### Task 7b: Text for marks without subtitles (step 5 follow-up)

> **2026-12-08:** port from `18bf558`: keep its server part (`alt_text`, PATCH rules — by
> `/marks/client/:clientId` as the WIP does, marks are queued), `content.js` and `background.js`;
> rewrite the `yt_main.js` part on the current loader (`captionTracks`, `chooseTrack`, shared read
> cache). If the sentence mode of the translation already loaded the spoken-language transcript for
> this video, reuse it. The `fetchThroughPlayer` ban applies to MARK lookups only (sentence mode may
> use `readTrack`). Measure on live YouTube how often the direct fetch returns nothing (PO-token
> wall) before C1; if mostly empty, bring the choice «flashing captions vs time-only marks» to C1.

Spec: rework plan step 5; Astra №21, №22, №32; similar-projects Б1, Г6. Gives «blind» marks
(overlay off, clean screen) their line and gives ASR marks a second opinion.

- DB: `ALTER TABLE marks ADD COLUMN alt_text TEXT` and `ADD COLUMN alt_source TEXT` (guarded by a
  column check, non-destructive). `PATCH /marks/:id {text, prev, next, source}` only fills a mark
  whose `text` is empty; `{alt_text, alt_source}` may always be set once.
- `yt_main.js`: new message `yt-mark-lines {videoId, t, requestId}` → reply with the cue at `t` and
  its neighbours from the video's English track (author track preferred, auto-captions `asr`
  allowed), using the direct `fetchTrack` path ONLY — never `fetchThroughPlayer` (it loads the
  captions module and may flash YouTube's own captions during playback). Cache one transcript per
  videoId in the page. No track / PO-token wall → reply empty, nothing else happens.
- content.js after a successful YouTube video mark: `source:'none'` → ask `yt-mark-lines`, then
  `PATCH` text/prev/next with `source:'youtube-late'`; `source:'asr'` → ask the same and PATCH
  `alt_text` (+ `alt_source:'youtube'|'youtube-asr'`) when the YouTube line differs. Background,
  no UI, no retry loop; failure keeps the mark as is (time + url are enough to return).
- Not now: re-recognizing the stored scene with Whisper on reopen (Astra №21 «M» variant) —
  only if the pilot shows many blind marks on videos without any YouTube captions.
- Tests: `lib/cues.js`-style pure helper for picking cue+neighbours from a transcript at `t`
  (reuse `markNeighbours`); server PATCH rules (no overwrite of non-empty text, alt_text once);
  e2e: on video.html a mark with empty overlay gets its text from a stubbed `yt-mark-lines` reply.

### Task 8: Pool of noticed items (step 7)

> **2026-12-08: split.** **8a** = server: tables, vocab migration, add/refresh from marks,
> `GET /pool`, in a new `server/learning/pool.js` (Task 9 needs only this). **8b** = `/pool/seen`,
> `extension/lib/pool-match.js`, underline in overlay and panel, «Пул» list in `sidepanel.js`.

Spec: rework plan step 7.

- Table `pool(id INTEGER PRIMARY KEY, term TEXT, term_norm TEXT UNIQUE, context TEXT, source TEXT,
  origin TEXT ('mark'|'dict'|'review'|'vocab'), video_id TEXT, url TEXT, t REAL, mark_id INTEGER,
  added_at TEXT, last_mark_at TEXT, seen INTEGER DEFAULT 0, retired_at TEXT)`;
  table `pool_examples(term_norm, mark_id, video_id, url, t, context, added_at, PRIMARY
  KEY(term_norm, mark_id))` — every own scene where the term was marked (for «two own scenes»,
  Astra №26, Б2). Terms are whole expressions when the meaning lives in the expression
  (*I didn't see that coming*, not *coming*; Astra №10); `context` keeps the line it answered. table `pool_seen(term_norm,
  line_hash, day, PRIMARY KEY(term_norm, line_hash))` to count each encounter once.
- One-time migration of `data/vocab.json` → pool (origin `vocab`), idempotent (a `meta` key/value
  table records `vocab_migrated=1`); vocab.json is NOT modified or deleted.
- New marks with a `term` (word marks, review results) add/refresh the pool item
  (`last_mark_at`=now, `seen`=0, `retired_at`=null).
- `GET /pool?active=1` → `[{id, term}]` for highlighting (cache in background, refresh every
  5 min). `POST /pool/seen {terms:[term_norm], line}` → increments `seen` once per (term, line
  hash); when `seen >= config.pool.retireAfter` (default 8) → `retired_at`=now.
- Highlight: `extension/lib/pool-match.js` (pure, tested): given a line and active terms
  (single words and multi-word phrases, case-insensitive, word boundaries, simple English
  inflection: -s/-es/-ed/-ing/-'s) returns match ranges. Overlay and panel transcript underline
  matches (dotted underline, no colour flash). Old «new for you» underline by CEFR level is
  disabled when `features.levelUnderline` (new flag, default false) is false. Pool highlighting
  itself is behind `features.poolHighlight` (default true) so the owner can switch it off if it
  starts to feel like homework (Г4).
- Panel: «Пул» list (collapsed by default, in «Мой прогресс» or settings area): term, context,
  date, «▶» link to the own scene (url at t − 3 s); no counts of «not yet reviewed», no
  statuses to maintain; nothing intrusive.
- Tests `server/test/pool.test.js` (migration idempotent, vocab.json untouched — compare bytes,
  seen dedupe, retirement threshold, re-mark resets, a second mark of the same term from another
  video adds a second `pool_examples` row) and `server/test/pool-match.test.js` (multi-word
  expressions).

### Task 9: Review (разбор) + recommendations (step 6 + step 9 recommendations)

> **2026-12-08:** before the Codex task Claude tunes `server/tutor/review.md` on the real E4B
> (synthetic marks; real marks only in the git-ignored ledger) and adds review cases to the live
> regression set. Start with a limit of 30 marks per review (E4B, context 8192, JSON schema) instead
> of 60; raise only if measurements allow. Depends on 7b and 8a, not on 8b.
>
> Also (audit): check all three item kinds on E4B (`meaning`, `chunks`, `unclear`), with synthetic marks
> for any kind missing among real ones (owner 2026-12-07). Temperature 0. The optional retention file is
> NOT git-tracked: `server/tutor/private/` is git-ignored and its content never printed (roadmap §10; the
> repo is public). Mark density stays never a reason to call a video too hard (plan rule; the roadmap's
> «warn on high density» is replaced — question for C1).
>
> **Prompt tuned by Claude on E4B (2026-12-08, `docs/experiment/models/2026-12-08-review-prompt.md`) — these
> replace the matching lines below:** `server/tutor/review.md` is committed and is the prompt. NO
> `response_format: json_schema`: ask for plain JSON, parse tolerantly (strip a code fence, `parseJsonLoose`),
> validate the shape on the server, one retry on invalid JSON, then a short error. `max_tokens` ≈ 900.
> The server sets `suspect: true` on a mark whose `alt_text` differs from `text` (word overlap low) — such
> marks must come back as `unclear` (server enforces: a suspect mark the model explained becomes `unclear`).
> Recommendation context goes to the model as `context.facts` (ready Russian phrases), `context.channels`,
> `conversationAllowed`, `afterPause`; `reason` must be one of the facts (server checks, else replaces with
> the closest fact). The model does not get `previous`; the UI shows the older own scene under the item
> («Раньше: «line» — title»). The server drops `example` from `unclear` items. Live regression: add a runner
> for `docs/experiment/models/fixtures/live-regression-review.json` (cases written by Claude) to
> `live-regression.js` and keep it green on E4B.

Spec: rework plan step 6, roadmap §9.

- Tutor instruction file `server/tutor/review.md` (Russian answer language; English examples):
  input = marks since the last review with surrounding lines; pick at most 3 places; for each:
  the word/phrase, meaning in this context, one example; no grammar rules unless asked; no praise,
  no encouragement, no evaluation; doubtful ASR lines are flagged; everything else → pool terms.
  Additions from the reports (Astra №7, №10, №22, №23, №26; Б1, Б5, Г6):
  - read the NEXT line too: the reply often shows whether the marked line was a joke, a request
    or a refusal — say so in one phrase when it matters;
  - each item has a `kind`: `meaning` (idiom / hint / reference), `chunks` (familiar words merged
    by ear — show the meaning groups with « | », e.g. «could you | have it | done by…», no
    phonetics lecture), `unclear` (the line looks like a recognition error: it does not fit
    prev/next, or `alt_text` from YouTube differs in meaning → say «похоже на ошибку
    распознавания, переслушай» and do NOT explain the line);
  - prefer the whole expression as the term when the single word loses the meaning;
  - if `previous` (an older own scene with the same term) is given, contrast the two uses in one
    sentence.
  The controller (Claude) may later replace the file contents; code must load it at each review.
  Optional private file `server/tutor/private/retention.md` appended to the system prompt if it
  exists (git-tracked, but never printed in UI or logs).
- `POST /review/run` → collect unreviewed marks (limit 60, newest first, grouped by video);
  if none → `{empty:true}`. Call LM Studio role `tutor` with a JSON response schema
  (LM Studio `response_format: {type:'json_schema', ...}`):
  `{items:[{mark_id, kind:'meaning'|'chunks'|'unclear', term, meaning, example}] (maxItems 3),
  pool:[{mark_id, term}], recommendations:[{type: 'video'|'reading'|'conversation'|'repeat'|'rest',
  text, reason}] (exactly 2)}`.
  Each mark in the prompt carries `text, prev, next, source, alt_text` (Task 7b) and, when the
  pool already has an example of a term found in its text from ANOTHER video, `previous:{context,
  title}` (max 1 per mark; Astra №26).
  Server enforces: `items.length<=3` (truncate); `unclear` items add nothing to the pool (a
  made-up line must not become a word to remember, Г6); other marks get a pool term from items or
  `pool`, fallback = the mark's own `term` only — no «longest non-stopword» guess (it fills the
  pool with noise, Г4); a mark the model skipped and that has no `term` is just marked reviewed
  and stays reachable by time. Recommendations exactly 2 + the client always adds «своё».
  Recommendation context computed by the server and passed in the prompt: last 7 days hours by
  kind, days since last reading / conversation / repeat, pool size, top channels by number of
  RETURNS (distinct days with English time on the channel, last 60 days), `afterPause` (no English
  time in the last 3+ days); and
  `conversationAllowed` = false if a conversation recommendation was given in either of the last
  2 reviews (server also strips a disallowed conversation rec and asks for none — replace with
  `repeat` or `reading`).
  Recommendation rules in `review.md` (Astra №18, №27; Б7, Г5): one familiar option (a channel
  the owner returns to) + one new option, each with a concrete `reason` from observed habits
  («ты 4 раза возвращался к этому автору»); when `afterPause` — the familiar option is a known
  favourite channel, and the text never mentions the pause, missed days or rhythm; mark density
  is never a reason to call a video too hard; `rest` (incl. «русский вечер») is a normal option.
- Tables: `reviews(id, created_at, mark_ids TEXT json, result TEXT json, model TEXT, ms INTEGER)`;
  marks get `reviewed_at`, `review_id`; items/pool terms go to the pool (Task 8 API).
- Panel: button «Разбор» (no reminders, no badges, no «N меток ждут»): shows the ≤3 items, then
  the 2 recommendations + «своё» as plain text lines; «нет новых меток» when empty; errors →
  one line. `/review/last` returns the last review for re-display. The owner may close the review
  after the first item — nothing is «unfinished» (Astra №12).
- Back to the voice (Astra №7, №9; Б1): every item shows the marked line and, smaller, the next
  line (the reply), plus «▶ сцена». It opens the scene at `max(0, t − 3)` s: if a tab already
  plays that video (same `videoId`), background asks its content script to set
  `currentTime` (no pause, no loop, no auto-replay); otherwise a new tab with the url (YouTube:
  `&t=`; other sites: the url only). Marks without text (`source:'none'` after 7b) still get a
  plain «▶ сцена» line so a blind mark is never lost.
- Tests `server/test/review.test.js` with a stubbed LM (in-process): ≤3 items even when the model
  returns 5; marks marked reviewed; pool filled for marks with a term; `unclear` item adds nothing
  to the pool; no longest-word fallback; `previous` attached only from another video;
  `review.md` contains the «no pauses / missed days» and «unclear» rules (test reads the file);
  conversation stripped when disallowed; empty case. e2e: «▶ сцена» seeks
  the already open video.html tab without pausing it. Integration test `test/integration/review.test.js` (skips if LM Studio
  down): 5 runs on the same fixed set of 8 marks → every result has ≤3 items and 2 recs (this is
  the spec's «5 одинаковых наборов» check); log timings.

### Task 10: Reading (step 8)

Spec: rework plan step 8.

- content.js, top frame only, pages without a main video: reading time accrues when the tab is
  visible and focused and there was scroll/mouse/key activity in the last 60 s; language =
  `<html lang>` 2-letter, else a heuristic in `extension/lib/lang-detect.js` (pure, tested: share
  of Latin letters + English stopword ratio on `document.body.innerText` sample ≤ 5000 chars).
  Sent as `kind:'reading'`, site/channel = hostname, title = document.title (only for English),
  via the same `cs:watch` path. Excluded sites: `config.journal.excludeSites` (hostname suffixes,
  default `["docs.", "developer.", "learn.microsoft.com", "github.com", "stackoverflow.com"]`,
  the owner edits it) → not counted.
- Mark on a page: Alt+Right with a non-empty selection → `{kind:'reading', term: selection
  (≤80 chars), text: the sentence around the selection (≤400 chars), url, title, lang}`. Without a
  selection on a non-video page → nothing (no error UI). Sentence extraction in
  `lib/lang-detect.js` or `lib/sentence.js` (pure, tested).
- **Video pages too (Astra №11, Б4):** the first reading is the comment thread under the video
  just watched. Today `content.js` ignores the selection when the frame owns a video
  (`mark:make` handler and the keydown fallback pass `''`). New rule on every page, YouTube
  included: a non-empty selection OUTSIDE the player/overlay → reading mark (as above, plus
  `videoId` of the page so the review can link the comment to the video); no selection → the
  usual video mark. Reading TIME on a video page is not counted separately (watch time already
  runs). The selection is not cleared, the video is not paused.
- Tests for lang-detect / sentence; journal accepts `kind:'reading'`; e2e on video.html with a
  comment-like block: selection + Alt+M → reading mark with the sentence; no selection → video
  mark (existing test keeps passing).

### Task 11: Journal «Мой прогресс», channel fit log (step 9)

Spec: rework plan step 9.

- «Мой прогресс» (learning-panel.js `openProgress`) rebuilt: tiles = English hours total, this week,
  English share (week/all), number of channels/topics with English time, mark density
  (marks per 10 min of English video, last 30 days; reading marks per 1000 words is NOT required),
  pool size active/retired. The CEFR chart and assessment history are hidden (behind
  `features.assessment`). Markdown export `/learning/export.md` gains these sections.
  Tiles are plain numbers with neutral labels: mark density is labelled as a fact («меток на
  10 мин»), never as difficulty or progress (Г5, №27); no unreviewed-marks count (№12); no
  «days in a row» or «last active N days ago» (№18). Background-listening hours count as English
  time, nothing more (Astra №4).
- Video fit (`/learning/fit` verdict easy/good/challenging/hard): the panel already computes it;
  save it to new table `channel_fit(day, channel_id, channel, video_id, verdict, PRIMARY
  KEY(video_id))` and show a per-channel line in the journal («Канал: подходит ×3, сложновато ×1»).
  Show only the verdict word: the old verdict texts carry advice («используй паузы», «0.75×») and
  are not shown in the journal. The verdict comes from vocabulary/speech rate (`adapt.js`), never
  from marks. Also a per-channel «возвращался N дней» (distinct days) — the same number the
  review uses as a recommendation reason.
- Tests for the new aggregation queries.

### Task 12: Conversation + repeats (step 11)

> **2026-12-08 (owner):** decided — the conversation stays in the side panel as an exception to «panel = settings
> and diagnostics». Prompt first on the real E4B (as Task 9). Reconcile `config.json routing.chat:
> "claude"` with `claudeEnabled:false` (local E4B) in this task.

Spec: rework plan step 11.

До начала задачи 12 решить, где разместить разговор, если боковая панель будет только для диагностики и настроек. [Решение владельца и открытый вопрос](../../subtitle-tutor/HANDOFF.md#отображение-и-панель).

- Conversation prompt (role `tutor`): replies in English, 1–2 corrections per learner turn as a
  natural recast (no lectures), uses up to 2 active pool terms naturally, no evaluation, no `eval`,
  no praise. Put it in `server/tutor/conversation.md`, loaded per request.
  Additions from the reports (Astra №13, №14, №16; Б6, Г7):
  - Start from a scene (optional): «Разговор» can take a mark (default: the latest video mark);
    its `text/prev/next/title` go into the system prompt as the scene. The owner speaks first —
    typically what they wanted to say to the author or the hero; Gemma answers as a participant
    in that argument, not as a teacher. No «retell the video» task. Without a mark → free talk.
  - The spec's 1–2 recasts are a ceiling, not a quota: recast only when it helps say the owner's
    own thought more precisely; often 0.
  - Ask back in English only when the MEANING is unclear (who drove whom), never about grammar;
    at most one clarifying question in a row.
  - Whisper text of the owner's turn is shown before sending and is editable; an obvious
    recognition error is never treated as the owner's mistake (no pronunciation advice).
  - Any turn can be the last: no summary, no error list, no score at the end; closing the panel
    ends the conversation.
- Repeat (type C): `GET /repeat/candidates` → videos with marks older than 7 days (videoId, title,
  t of first mark, marks count). Panel lists them (on request only). Opening one → YouTube URL with
  `&t=` 30 s before the first mark; the session's new marks on that video are counted; journal
  shows «повтор: было N меток → стало M» (store in table `repeats(video_id, first_marks,
  repeat_marks, day)`). Subtitles are not auto-enabled for a repeat.
- Monthly control scene: the recommendation context includes `controlSceneDue` (no `repeat` of
  kind control in 30 days) so the review may suggest it; no reminders elsewhere.
- Tests for candidates query, repeat delta, prompt contains no eval; a scene mark is injected
  into the system prompt; no end-of-conversation summary request exists.

### Task D: Display — «Оригинал» and «Перевод» checkboxes with per-language defaults (owner 2026-12-08)

Spec: `subtitle-tutor/HANDOFF.md` «Отображение и панель», limited by the frozen scope: WITHOUT
rebuilding the panel.
- Two independent checkboxes in the panel settings: «Оригинал» (the line over the video) and
  «Перевод» (the translation under it): both, one, or none. «Перевод» alone = reverse subtitles
  (e.g. Russian speech with English text under nothing).
- Per video language (en/ru) defaults, remembered per language when changed in the panel: Russian
  videos — «Оригинал» off, «Перевод» as chosen; English videos — «Оригинал» on.
- The translation label depends on the video language: «на русский» / «на английский».
- Hotkeys per the owner's HANDOFF decision: one key for a quick on/off of the LAST chosen set
  (reversible interpretation: Alt+C becomes that key; Alt+T toggles «Перевод» inside the set). A
  checkbox «Запомнить для роликов на этом языке» stores the set as the default for the video language.
  ⚠ Ask the owner at C1 before Task D starts: per-channel memory vs per-language default, and the keys.
- Translation without the original line must work in both modes (sentence mode follows video time;
  line mode needs the line source running even when it is not shown).
- Tests: unit for the defaults logic; e2e on video.html for the four combinations, each for an
  English AND a Russian video (both translation directions).

### Not in this plan (owner / later)

- Step 10 (dubbing service check) — manual check by the owner with a subscription.
- Step 12 (deleting disabled code) — two weeks after step 11.
- Usage gates («неделя пользования», «10 роликов») — the owner.
- From `docs/ideas/`, deliberately not built now (2026-12-07):
  - one-shot translation of a single line, a 5th hotkey (Astra №6, Б3) — only if Alt+T on/off
    proves annoying in real evenings;
  - semantic search over own marks (Astra №25) — back to it when there are hundreds of marks;
  - «теперь могу» diary (№17), voice notes to the future self (№31) — new UI that risks empty
    fields; the owner may ask for №17 as a single optional text line in the journal later;
  - dictionary → search button (№28) — Chrome's own «search Google» does it;
  - Whisper re-recognition of a stored scene (№21 M-variant) — see Task 7b;
  - everything that is a viewing habit, not code (№1–5, №8, №19, №29, №30, №32) — the owner's
    evenings; №30 belongs to step 10.
