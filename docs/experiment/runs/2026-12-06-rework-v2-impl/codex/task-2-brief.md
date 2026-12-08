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
   - `[путь вне проекта]`: split `en-short.mp4` into the init segment (ftyp+moov) and media fragments
     (moof+mdat pairs) with a tiny MP4 box parser in `test/helpers/mp4.js`; push them through
     `POST [путь вне проекта]` exactly the way `extension/sidepanel.js → pushMse` does (same body fields:
     videoId, sb, mime, start, end, init, data — read `pushMse` and `server/stream-asr.js`);
     then call `POST [путь вне проекта]` with `t` advancing from 0 every 1 s until lines arrive
     (timeout 60 s); assert ≥1 line, line times within [0, duration+1], text overlaps fixture
     words ≥50%; then `POST [путь вне проекта]` → ok.
   - `npm run test:integration` = `node --test "test/integration/*.test.js"` (already in package.json).
5. Report the measured Whisper time for `/transcribe` and time-to-first stream line.

Acceptance: `npm test` (unit) passes and doesn't start Whisper; `npm run test:integration` passes
on this machine (RTX A3000, venv present, ffmpeg in PATH); `git status` shows no changes in
`server/data`, `server/settings.json`.

