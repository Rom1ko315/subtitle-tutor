State: Tasks 1 and 2 are done (Task 2 may still be uncommitted in the working tree when you start — build on the working tree as it is). Read the current `ST_Sentences` API in extension/lib/sentences.js and the `[путь вне проекта]` route in server/server.js before writing code; use them as they ARE (names/semantics may have been refined: sentenceAt gap rules, no Next).

Controller decisions and facts for Task 3:
- Do NOT send `after` for sentences: the server ignores it by default (`translation.sentenceNext: false`), because on E4B the Next context made the model translate the next sentence instead of the target (measured). Send `before` = up to 2 previous sentences WITH their translations (only those already translated), plus `title`/`channel` of this video.
- An answer of '' (e.g. a no-speech source like "[ __ ]" alone) means "nothing to show": store it as done, show nothing, do not retry.
- `unsure: true` → show it, re-ask at most once 20 s later (same policy as line mode), then final until a reset.
- Sentence mode must work for BOTH directions: English videos (transcript en → translation ru) and Russian videos (transcript ru → translation en). The spoken-language track may be manual OR auto (`kind: 'asr'`): the reported English video has ONLY auto-captions; YouTube's current English auto-captions are punctuated. Russian manual captions observed are punctuated too.
- The overlay's ORIGINAL line source stays as it is (English manual captions, else Whisper). Only the translation under it switches to sentence mode. So on the reported video the original line is Whisper's while the translation comes from YouTube's auto-caption sentences — that is intended.
- The `readTrack` PO-token fallback in yt_main.js may switch the player's captions on and back; reuse it as loadOverlay does; do not add new player-visible side effects.
- Measured speed (E4B): ~1.0 s per English sentence, ~0.8 s per Russian one; ~20 sentences per 83 s of speech → about 20 s of model time per 83 s of video, so 60 s of prefetch keeps ahead even at 1.5×. Still keep one request at a time.
- Hidden tab: no prefetch requests while document.hidden; resume on visibilitychange.
- Keep the existing notices (local_busy / low_memory / down) for a failure of the FIRST sentence request the same way line mode does; do not turn Alt+T off for an `unsure` answer.
- Add to the report a precise checklist of what must be verified live on real YouTube (EN auto-captions video, RU manual-captions video, seek, SPA navigation to the next video, translation toggled before/after subtitles on, panel reset button).
