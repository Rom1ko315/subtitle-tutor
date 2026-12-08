# Task 2 report

Status **DONE** on `rework-v2`.

## Requirement checklist

Evidence paths are relative to `subtitle-tutor/server` unless otherwise indicated.

- [x] Resolve `ST_DATA_DIR` in the shared path helper and use it for all server data consumers, including the default learning DB and cached local transcripts. `paths.js:5`, `claude.js:11`, `lmstudio.js:9`, `router.js:22`, `vocab.js:8`, `local/index.js:16`, `local/transcribe-job.js:14`, `learning/db.js:8`.
- [x] Read and write `settings.json` in the override directory when `ST_DATA_DIR` is set and at `server/settings.json` otherwise. `paths.js:9`, `settings.js:12`, `settings.js:40`, `test/paths.test.js:33`.
- [x] Keep tuning results, profile caches, LM Studio load records, and temporary audio inside the isolated profile. `paths.js:17`, `paths.js:21`, `server.js:82`, `autotune.py:108`, `autotune.py:164`, `autotune.py:443`, `autotune.py:517`, `whisper.js:11`, `stream-asr.js:24`.
- [x] Apply `ST_PORT` at listen time and bind only to `127.0.0.1`. `server.js:375`.
- [x] Apply `ST_LOG_DIR` through the same path helper. `paths.js:13`, `log.js:6`.
- [x] Preserve the default absolute paths byte for byte with no environment overrides. `test/paths.test.js:16`, `autotune.py:517`.
- [x] Provide `startServer({ env })` with a fresh temp profile, learning DB, and log directory. Spawn `node server.js` with a free port allocated by the listener through `ST_PORT=0`. `test/helpers/server.js:13`, `test/helpers/server.js:27`.
- [x] Wait up to 60 seconds for `/health` and return `{ url, stop, dataDir }`. `test/helpers/server.js:91`, `test/helpers/server.js:101`.
- [x] Stop the process tree and remove the temporary directory using Windows tree termination with a managed-worker shutdown fallback and a process group on POSIX. `test/helpers/server.js:59`, `server.js:403`.
- [x] Generate `en-short.wav` from the exact sentence “The quick brown fox jumps over the lazy dog. We are testing the speech recognizer today.” using the existing `.venv` and the local Piper `en_US-lessac-medium.onnx` voice. The WAV is 6.165 seconds, mono PCM at 16 kHz, and 197,356 bytes. `test/fixtures/make-fixtures.js:8`, `test/fixtures/make-fixtures.js:12`, `test/fixtures/make-fixtures.js:29`, `test/fixtures/en-short.wav`.
- [x] Encode the same audio as fragmented, audio-only MP4 AAC with the required FFmpeg settings. The MP4 is 6.229 seconds and 49,607 bytes. `test/fixtures/make-fixtures.js:30`, `test/fixtures/en-short.mp4`.
- [x] Leave both small binary fixtures ready for the controller’s commit. The generator is re-runnable and integration tests read the binaries directly. `test/fixtures/make-fixtures.js:34`, `test/fixtures/make-fixtures.js:41`, `test/integration/smoke.test.js:68`, `test/integration/smoke.test.js:81`.
- [x] Skip recognition cases with an explicit reason when CUDA or the Whisper worker cannot start. `test/integration/smoke.test.js:45`, `test/integration/smoke.test.js:67`, `test/integration/smoke.test.js:80`.
- [x] Require a 200 response and JSON `ok: true` from `GET /health`. `test/integration/smoke.test.js:30`, `test/integration/smoke.test.js:62`.
- [x] Send the WAV to `POST /transcribe?source=tab&lang=en` as `audio/wav`, require at least 70% of the fixture words regardless of case or punctuation, and print elapsed Whisper milliseconds to stdout. `server.js:194`, `test/integration/smoke.test.js:15`, `test/integration/smoke.test.js:67`.
- [x] Split MP4 into the `ftyp+moov` initialization segment and `moof+mdat` media fragments with timestamps from the MP4 boxes. `test/helpers/mp4.js:25`, `test/helpers/mp4.js:49`.
- [x] Send each fragment in order with the same `videoId`, `sb`, `mime`, `start`, `end`, `init`, and `data` fields used by `pushMse`. `../extension/sidepanel.js:485`, `stream-asr.js:72`, `test/integration/smoke.test.js:85`.
- [x] Poll `POST [путь вне проекта]` from `t=0`, advancing by one second per tick for up to 60 seconds. Require at least one line, enforce the `[0, duration+1]` timestamp range and 50% word overlap, and require `ok: true` from `POST [путь вне проекта]`. `test/integration/smoke.test.js:94`, `test/integration/smoke.test.js:106`, `test/integration/smoke.test.js:114`.
- [x] Use the existing `npm run test:integration` command, which runs `node --test "test/integration/*.test.js"`. `package.json:12`.
- [x] Measure Whisper time and time to the first stream line on the RTX A3000. The final run measured **655 ms** in Whisper, **673 ms** for the WAV HTTP request, and **1,254 ms** from the first fragment push to the first stream line. `test/integration/smoke.test.js:76`, `test/integration/smoke.test.js:107`.
- [x] Run the unit suite without starting Whisper, pass the integration suite on CUDA, and verify `git status` for `server/data`, `server/settings.json`, and `server/logs` is empty. `package.json:11`, `package.json:12`, `test/helpers/server.js:27` and verification below.

## Verification

- `cd subtitle-tutor/server; npm run test:integration` with CUDA available. Final run **4 passed, 0 failed, 0 skipped** in 6.85 seconds. This count includes the parent test and three endpoint cases.
- `cd subtitle-tutor/server; [путь вне проекта] = '-1'; npm run test:integration`. **2 passed, 0 failed, 2 skipped**. Both recognition cases reported `CUDA unavailable: Whisper started on cpu`.
- `cd subtitle-tutor/server; npm test`. Final full unit run **7 passed, 0 failed, 0 skipped**.
- `node subtitle-tutor/server/test/fixtures/make-fixtures.js`. Exit 0. For each binary, `ffprobe -v error -show_entries stream=codec_name,codec_type,sample_rate,channels:format=duration,size -of compact <fixture>` confirmed one 16 kHz mono audio stream. The MP4 parser found four consecutive fragments ending at 6.2289375 seconds.
- From the repository root, `git ls-files -m -o --exclude-standard -- subtitle-tutor/server | Where-Object { $_ -like '*.js' } | Sort-Object -Unique` identified the files for `node --check $taskFile`. **18 CommonJS files passed**. After the timeout rounding change, `node --check subtitle-tutor/server/test/integration/smoke.test.js` passed again. No ES modules changed.
- `$taskProbe | & .codex-out/task-2/python/python.exe -` ran the inline Python probe using `runpy.run_path` on `autotune.py`. Isolated `--quick --json` returned `needsTuning: true`, and a stubbed LM Studio command produced its load record in the temporary data directory. Both assertions passed.
- `git diff --check` exited 0. `git status --short -- subtitle-tutor/server/data subtitle-tutor/server/settings.json subtitle-tutor/server/logs` returned no entries. All test-owned smoke directories were removed. The production paths were never used by the test servers.

## Files changed

21 repository files plus this report.

- Profile paths and consumers (`paths.js`, `settings.js`, `log.js`, `claude.js`, `lmstudio.js`, `router.js`, `vocab.js`, `learning/db.js`, `local/index.js`, `local/transcribe-job.js`, `whisper.js`, `stream-asr.js`, `autotune.py`, `server.js`).
- Tests and helpers (`test/paths.test.js`, `test/helpers/server.js`, `test/helpers/mp4.js`, `test/integration/smoke.test.js`).
- Fixture generator and binaries (`test/fixtures/make-fixtures.js`, `test/fixtures/en-short.wav`, `test/fixtures/en-short.mp4`).

Proposed commit message  
`test: isolate Subtitle Tutor server profiles and smoke-test Whisper routes`

## Concerns and browser coverage

- The sandbox could not execute the installed base Python or FFmpeg. For the CUDA verification, I temporarily pointed the existing venv at an unpacked Python 3.14.7 runtime, added portable FFmpeg to that shell’s `PATH`, and pointed `HF_HUB_CACHE` at a temporary snapshot assembled from the checkout’s existing model blobs. The venv configuration was restored byte for byte and the temporary tools and cache were removed. No dependencies were installed.
- Windows denied `taskkill /T` inside the sandbox. The final run exercised the IPC fallback and removed the temporary profile. Earlier diagnostics were cleaned up after the fallback was corrected.
- The smoke test exercises the server contract used by `pushMse`. Actual playback and caption rendering in Chrome were outside this run. A controller browser check can confirm that a real MSE audio source supplies fragment timestamps and captions through the existing extension flow.
