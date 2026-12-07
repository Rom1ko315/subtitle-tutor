# Subtitle Tutor v2 — implementation plan (executor: Codex)

Spec (binding): `subtitle-tutor-rework-plan.md` (steps 0–12) and `subtitle-tutor-roadmap V2 .md`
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

## Wave C — NOT executed in this run (owner gate: live check + manual review pilot first)

### Task 8: Pool of noticed items (step 7)

Spec: rework plan step 7.

- Table `pool(id INTEGER PRIMARY KEY, term TEXT, term_norm TEXT UNIQUE, context TEXT, source TEXT,
  origin TEXT ('mark'|'dict'|'review'|'vocab'), video_id TEXT, url TEXT, added_at TEXT,
  last_mark_at TEXT, seen INTEGER DEFAULT 0, retired_at TEXT)`; table `pool_seen(term_norm,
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
  disabled when `features.levelUnderline` (new flag, default false) is false.
- Panel: «Пул» list (collapsed by default, in «Мой прогресс» or settings area): term, context,
  date; nothing intrusive.
- Tests `server/test/pool.test.js` (migration idempotent, vocab.json untouched — compare bytes,
  seen dedupe, retirement threshold, re-mark resets) and `server/test/pool-match.test.js`.

### Task 9: Review (разбор) + recommendations (step 6 + step 9 recommendations)

Spec: rework plan step 6, roadmap §9.

- Tutor instruction file `server/tutor/review.md` (Russian answer language; English examples):
  input = marks since the last review with surrounding lines; pick at most 3 places; for each:
  the word/phrase, meaning in this context, one example; no grammar rules unless asked; no praise,
  no encouragement, no evaluation; doubtful ASR lines are flagged; everything else → pool terms.
  The controller (Claude) may later replace the file contents; code must load it at each review.
  Optional private file `server/tutor/private/retention.md` appended to the system prompt if it
  exists (git-tracked, but never printed in UI or logs).
- `POST /review/run` → collect unreviewed marks (limit 60, newest first, grouped by video);
  if none → `{empty:true}`. Call LM Studio role `tutor` with a JSON response schema
  (LM Studio `response_format: {type:'json_schema', ...}`):
  `{items:[{mark_id, term, meaning, example}] (maxItems 3), pool:[{mark_id, term}],
  recommendations:[{type: 'video'|'reading'|'conversation'|'repeat'|'rest', text}] (exactly 2)}`.
  Server enforces: `items.length<=3` (truncate), every mark gets a term in items or pool (fallback:
  the mark's own `term` or the longest non-stopword of its text), recommendations exactly 2 +
  the client always adds «своё».
  Recommendation context computed by the server and passed in the prompt: last 7 days hours by
  kind, days since last reading / conversation / repeat, pool size, top channels; and
  `conversationAllowed` = false if a conversation recommendation was given in either of the last
  2 reviews (server also strips a disallowed conversation rec and asks for none — replace with
  `repeat` or `reading`).
- Tables: `reviews(id, created_at, mark_ids TEXT json, result TEXT json, model TEXT, ms INTEGER)`;
  marks get `reviewed_at`, `review_id`; items/pool terms go to the pool (Task 8 API).
- Panel: button «Разбор» (no reminders, no badges): shows the ≤3 items, then the 2
  recommendations + «своё» as plain text lines; «нет новых меток» when empty; errors →
  one line. `/review/last` returns the last review for re-display.
- Tests `server/test/review.test.js` with a stubbed LM (in-process): ≤3 items even when the model
  returns 5; marks marked reviewed; pool filled for all marks; conversation stripped when
  disallowed; empty case. Integration test `test/integration/review.test.js` (skips if LM Studio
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
- Tests for lang-detect / sentence; journal accepts `kind:'reading'`.

### Task 11: Journal «Мой прогресс», channel fit log (step 9)

Spec: rework plan step 9.

- «Мой прогресс» (learning-panel.js `openProgress`) rebuilt: tiles = English hours total, this week,
  English share (week/all), number of channels/topics with English time, mark density
  (marks per 10 min of English video, last 30 days; reading marks per 1000 words is NOT required),
  pool size active/retired. The CEFR chart and assessment history are hidden (behind
  `features.assessment`). Markdown export `/learning/export.md` gains these sections.
- Video fit (`/learning/fit` verdict easy/good/challenging/hard): the panel already computes it;
  save it to new table `channel_fit(day, channel_id, channel, video_id, verdict, PRIMARY
  KEY(video_id))` and show a per-channel line in the journal («Канал: подходит ×3, сложновато ×1»).
- Tests for the new aggregation queries.

### Task 12: Conversation + repeats (step 11)

Spec: rework plan step 11.

- Conversation prompt (role `tutor`): replies in English, 1–2 corrections per learner turn as a
  natural recast (no lectures), uses up to 2 active pool terms naturally, no evaluation, no `eval`,
  no praise. Put it in `server/tutor/conversation.md`, loaded per request.
- Repeat (type C): `GET /repeat/candidates` → videos with marks older than 7 days (videoId, title,
  t of first mark, marks count). Panel lists them (on request only). Opening one → YouTube URL with
  `&t=` 30 s before the first mark; the session's new marks on that video are counted; journal
  shows «повтор: было N меток → стало M» (store in table `repeats(video_id, first_marks,
  repeat_marks, day)`). Subtitles are not auto-enabled for a repeat.
- Monthly control scene: the recommendation context includes `controlSceneDue` (no `repeat` of
  kind control in 30 days) so the review may suggest it; no reminders elsewhere.
- Tests for candidates query, repeat delta, prompt contains no eval.

### Not in this plan (owner / later)

- Step 10 (dubbing service check) — manual check by the owner with a subscription.
- Step 12 (deleting disabled code) — two weeks after step 11.
- Usage gates («неделя пользования», «10 роликов») — the owner.
