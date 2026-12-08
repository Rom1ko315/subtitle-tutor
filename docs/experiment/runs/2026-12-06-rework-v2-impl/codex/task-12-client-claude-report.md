# Task 12 — CLIENT half (side panel): implementer report (Claude)

Branch `wave-c`, main copy. No git commands run. `README.md` (repo root) and the audit PDF were already modified/untracked before this task — not mine.

## Checklist

| # | Brief item | Where | Test | Test failed first |
|---|---|---|---|---|
| 1 | «Разговор» mode in the existing chat area: 💬 toggle in the controls row + thin bar (`из сцены`, `🔊 вслух`, ✕). History ≤12 turns only in panel memory (`conv` object); leaving the mode (✕ / 💬) or closing the panel ends it; nothing stored. Scene: «из сцены» → `scene: true` (latest video mark); «💬 поговорить» on a review item → `markId` of that mark, label shows its line | `extension/sidepanel.js:1126-1182` (conv, render/start/end/send), `:805-810` renderChat shows conv turns while on, `:2165-2176` bindings, `:2197-2200` send routing; `extension/sidepanel.html:59-64,73`; `extension/review-panel.js:34-46,57-58`; pure helpers `extension/lib/conversation.js` (`addExchange`, `requestBody`) | e2e `conversation.spec.js` tests 1, 2; unit `conversation-lib.test.js` | yes (unit: module missing; e2e: `#btnConv`/`.review-talk` missing) |
| 2 | **Superseded in the fix round (decision #41): now only in «Разговор» mode.** Voice never auto-sent (PTT, Alt+S and hands-free): recognized text lands in the field after what is typed, focus goes there; owner edits and sends. Applies to every mode (decision #37); the legacy `/chat` still receives the voice metadata if the owner sends it | `extension/sidepanel.js:1020` (finishUtterance), `:1027-1036` putVoiceText; `lib/conversation.js` `withVoiceText` | e2e test 1 (hands-free fake mic → `/transcribe` → field; no `/conversation`, no `/chat`); unit | yes |
| 3 | Reply shown as text and spoken with the English voice (`[{lang:'en'}]` → `/tts`) when the «🔊 вслух» setting is on (`settings.convSpeak`, default on, saved like other settings; turning it off stops playback) | `extension/sidepanel.js:34,1170-1176,2171-2175` | e2e test 1 (one `/tts` with lang en; none after unchecking) | yes |
| 4 | «💡 объяснить» unchanged (still `sendChat` → `/chat`) | `extension/sidepanel.js` btnExplain untouched | existing e2e suite | n/a |
| 5 | «Повторы» on request only: collapsed `<details>` in the settings (next to «Пул»), loads `GET [путь вне проекта]` only when opened; row = title + «▶» (no counts). ▶ → `POST [путь вне проекта]` then `bg:open-scene {url, t: firstT−30, repeat:true}` (open-scene adds its own 3 s lead, so ≈33 s). New tab of a repeat: background writes a one-shot note (session storage, 5 min TTL) for the video key; the content script asks `cs:subs-autostart` when it creates the subtitle state and skips the per-channel auto-start once; `subsByChannel` is never written; the owner's Alt+C/Alt+T still work and end the suppression. Seeking an already open tab does not touch its subtitles | `extension/repeat-panel.js`; `extension/sidepanel.html:151-155`; `extension/background.js:398,420-423,427-445,529-532`; `extension/content.js:911-933,942,956`; `extension/lib/scene.js:49-67` (`suppressOnce`, `takeSuppressed`) | e2e test 3; unit `scene-lib.test.js` (new test) | yes |
| 6 | «Мой прогресс» shows `GET [путь вне проекта]` lines under «Повторы» (ru: server line verbatim «повтор: было 3 метки → стало 1 метка»; en: same numbers in `pr_repeat_line`) | `extension/learning-panel.js:278-287,296,320` | e2e test 3 | yes |
| 7 | Anti-boredom: no counters/badges/reminders (repeat rows: title + ▶ only; nothing appears unless opened); all strings via `i18n.js` ru+en | `extension/i18n.js:148-154` (ru), `:311-317` (en); `sidepanel.css` tail | e2e test 3 asserts no digits in the row | — |

Notes:
- `/conversation` client timeout 90 s (server may ask the model twice at 30 s each).
- Legacy messages (💡, 🌐) produced during conversation mode appear in the same chat area and are saved to the legacy per-video chat as before; conversation turns are never added to that array.
- Server: no changes (only a new unit test file and a new test in `server/test/scene-lib.test.js`).

## Commands and counts

- `cd subtitle-tutor/server; npm test` → 410 tests, 410 pass, 0 fail (before: 2 new unit tests failed — missing module / `suppressOnce is not a function`).
- `cd subtitle-tutor/e2e; npx playwright test tests/conversation.spec.js` → first run 3 failed (missing UI), after implementation 3 passed.
- `cd subtitle-tutor/e2e; npx playwright test` → 72 tests: 71 passed, 1 skipped (the existing real-server test, skips without a live server), 0 failed (5.3 min). The only edit after this run started: the `/conversation` client timeout constant (60 s → 90 s); after it, `node --check` and `npx playwright test tests/conversation.spec.js tests/review.spec.js` → 6 passed.
- `node --check`: content.js, background.js, lib/conversation.js, lib/scene.js, e2e fake-server.js and spec, new unit test; ES modules sidepanel.js, review-panel.js, repeat-panel.js, learning-panel.js, i18n.js via `.mjs` copies in the scratchpad — all OK.

## Files changed

New: `extension/lib/conversation.js`, `extension/repeat-panel.js`, `server/test/conversation-lib.test.js`, `e2e/tests/conversation.spec.js`.
Modified: `extension/sidepanel.js`, `extension/sidepanel.html`, `extension/sidepanel.css`, `extension/review-panel.js`, `extension/learning-panel.js`, `extension/i18n.js`, `extension/background.js`, `extension/content.js`, `extension/lib/scene.js`, `server/test/scene-lib.test.js`, `e2e/tests/fake-server.js` (routes `/transcribe` (raw body), `/conversation`, `/tts`, `[путь вне проекта]`, `[путь вне проекта]`).

Proposed commit message:
`Разговор (клиент, задача 12): режим «Разговор» в боковой панели без сохранения истории, голос попадает в поле и не отправляется сам, ответы вслух английским голосом; «Повторы» по запросу с разовым отключением автостарта субтитров канала; строки повторов в «Моём прогрессе»`

## Live check (owner)

1. Reload the extension (⟳) and F5 the YouTube tab; server running with LM Studio (E4B/12B).
2. Panel → 💬: the bar «Разговор · из сцены · 🔊 вслух · ✕» appears, placeholder changes.
3. Hold 🎤 (or hands-free) and say a sentence: the text appears in the field and is NOT sent; edit, Enter → an English reply is shown and spoken by the English voice; uncheck «🔊 вслух» → next reply is silent.
4. Tick «из сцены» → the reply refers to the latest marked line. «Разбор» → «💬 поговорить» on an item → the conversation takes that line.
5. ✕ (or close/reopen the panel) → the conversation is gone; the next turn starts fresh. `chrome.storage` has no conversation text.
6. 💡 on a line → Russian explanation as before.
7. ⚙ → «Повторы» (collapsed): list of videos with marks older than 7 days; ▶ opens the video ~30 s before the first mark in a new tab, subtitles do NOT start by themselves even on a channel where they normally auto-start; Alt+C still turns them on. Open the same video again normally → auto-start works again.
8. 📈 «Мой прогресс» → «Повторы»: «повтор: было N меток → стало M».

## Fix round (reviewers Opus code + Fable scenarios; controller decision #41)

Line numbers are after the fix round. Every item's test was written first and failed for the right reason (4 of 4 e2e tests in `conversation.spec.js` and the 3 journal unit tests in `server/test/conversation.test.js` failed before the code).

| # | Fix | Where | Test | Failed first |
|---|---|---|---|---|
| 0 | Scope revert: in ordinary chat, recognized speech is sent to `/chat` by itself exactly as before (`await sendChat(text, {voice})`, maybeResume path unchanged); `send()` again calls `sendChat(v)` as before. Only in «Разговор» mode does the text go into the field and stay unsent | `extension/sidepanel.js:1026-1030` | e2e 1: hands-free in ordinary mode → one `/chat` with the transcript, field empty; then in conversation mode → field, no `/conversation`, `/chat` stays 1 | yes |
| 1 | ✕ / second 💬 while a reply is pending: `endConversation` aborts the in-flight `/conversation` (AbortController passed through `api(…, {signal})`), calls `player.stop()`, sets the status back to idle; `speak(say, {still})` re-checks the session before `player.play`, so a late TTS never plays | `extension/sidepanel.js:79-86,104-108` (api signal), `:878,898` (speak still), `:1170-1179` (endConversation), `:1188-1224` (sendConversation) | e2e 2: delayed reply → «Думаю» → ✕ → «Готов» at once; the fake server sees the request aborted; no assistant line, no `/tts` | yes |
| 2 | A failed turn: the owner's text goes back into an empty field (the user turn is removed from the view); the notice is the conversation's own banner «Модель недоступна — попробуй ещё раз» / «The model is not available — try again» (`api(…, {quiet:true})` skips the translation notice and its backoff); cleared on the next success and on ✕ | `extension/sidepanel.js:1209-1220`; `i18n.js` `conv_failed` | e2e 2: 503 `local_unavailable` → field = text, banner has the conversation text and no «перевод», no user line; Enter again → reply, banner gone | yes |
| 3 | After voice text lands in the field (conversation mode): status «Проверь и нажми Enter» / «Check it and press Enter» in the bar and ➤ highlighted (`.send.ready`) until sent or the field is emptied | `extension/sidepanel.js:1036-1054` (putVoiceText, renderVoiceHint); `sidepanel.html:63`; `sidepanel.css` tail | e2e 1 | yes |
| 4 | `pendingVoice` cleared when the field becomes empty (and on send / end) | `extension/sidepanel.js:2250-2254` | e2e 1 (empty field → hint and highlight gone) | yes |
| 5 | «💬 поговорить» from a review item shows a local line «Сцена: «<full line>»» in the conversation view (a `system` turn: not in the history, not saved) | `extension/sidepanel.js:1163-1169`; `i18n.js` `conv_scene_line` | e2e 3 (system line contains the full scene line; request history `[]`) | yes |
| 6 | Label «из сцены (последняя метка)» / «from scene (latest mark)» | `i18n.js` `conv_scene` | e2e 1 | yes |
| 7 | ▶ in «Повторы»: busy guard (disabled while starting/opening) — a double click starts one repeat and opens one tab. Journal lines name the video: server `journal()` uses the newest non-empty title of the video's marks → «Test video: было 3 метки → стало 1 метка»; no title → «повтор: …» (server change, allowed here). Panel shows ru verbatim; en reformats title + numbers | `extension/repeat-panel.js:27-41`; `server/learning/repeat.js:57-68`; `extension/learning-panel.js:278-285` | e2e 4 (dblclick → 1 `[путь вне проекта]`, 1 tab; progress line with title); unit `server/test/conversation.test.js` (updated two expectations + new test «the journal line names the video…», line 280) | yes |
| 8 | `conv_placeholder` with «ты»: «Скажи или напиши по-английски; Enter — отправить» | `i18n.js` | e2e 1 | yes |
| 9 | Second 💬 click while a conversation has turns: leaves the mode and ends the conversation (no silent restart); tooltip says so («…повторное нажатие заканчивает разговор» / «…press again to end the conversation») | `extension/sidepanel.js` btnConv → `endConversation`; `i18n.js` `btn_conv` | e2e 1 (second 💬 → bar hidden, conversation lines gone; title asserted) | yes (tooltip) |

Fake server (`e2e/tests/fake-server.js`): `/conversation` replies may be `{reply, delay}` or `{status, body}`; records `aborted` when the client drops the request; `/chat` route added.

Commands after the fix round:
- `cd subtitle-tutor/server; npm test` → 411 tests, 411 pass, 0 fail.
- `cd subtitle-tutor/e2e; npx playwright test tests/conversation.spec.js` → first 4 failed, after the fixes 4 passed.
- `cd subtitle-tutor/e2e; npx playwright test` → 73 tests: 72 passed, 1 skipped (real-server test), 0 failed (5.7 min); no edits after this run started.
- `node --check`: sidepanel.js, review-panel.js, repeat-panel.js, learning-panel.js, i18n.js (via `.mjs` copies), `server/learning/repeat.js`, e2e spec and fake server — OK.

Files changed in the fix round: `extension/sidepanel.js`, `extension/sidepanel.html`, `extension/sidepanel.css`, `extension/i18n.js`, `extension/learning-panel.js`, `extension/repeat-panel.js`, `server/learning/repeat.js`, `server/test/conversation.test.js`, `e2e/tests/conversation.spec.js`, `e2e/tests/fake-server.js`.

Updated proposed commit message:
`Разговор (клиент, задача 12): режим «Разговор» в боковой панели без сохранения истории, в нём голос попадает в поле и ждёт Enter, ✕ обрывает ответ, ответы вслух английским голосом; «Повторы» по запросу с разовым отключением автостарта субтитров канала; строки повторов с названием ролика в «Моём прогрессе»`

Live-check additions: in ordinary mode (💬 off) hands-free speech is sent by itself as before; in «Разговор» the hint «Проверь и нажми Enter» appears and ➤ is highlighted; ✕ during «Думаю» returns to «Готов» and no voice follows; with LM Studio stopped a turn returns to the field with «Модель недоступна — попробуй ещё раз».

## Fix round 2 (re-review)

- **Bug:** `finishUtterance` chose the route by `conv.on` at the moment the transcript came back. If the owner spoke in hands-free «Разговор» and pressed ✕ during `/transcribe`, the speech was sent by itself to the ordinary `/chat`, which stores history.
- **Fix:** the mode is now recorded when the utterance starts (`markUtteranceStart` in `onUserSpeechStart` and in `startRecording('auto')`, so PTT, Alt+S and hands-free are all covered) and read when `finishUtterance` begins.
  - Speech is sent automatically only when it started in ordinary chat and the mode is still ordinary.
  - In every other case the text lands in the field and is not sent: it started in a conversation (even one ended since), or the mode changed in between.
  - Code: `extension/sidepanel.js:966-967` (`utteranceConv`, `markUtteranceStart`), `:1016`, `:1035-1038`.
- **Test, written first and seen failing:** the e2e test `conversation.spec.js:116` «speech that started in the conversation is never sent after ✕ during recognition».
  - Setup: the fake `/transcribe` is delayed 2.5 s (`setTranscript(text, delay)`); in hands-free conversation mode the owner speaks, then ✕ is pressed during recognition.
  - Before the fix the field stayed empty and the text went to `/chat`. After the fix the field holds the transcript, with no `/chat` and no `/conversation`.
- **Commands:**
  - `npm test` → 411 of 411 pass.
  - `npx playwright test tests/conversation.spec.js tests/review.spec.js` → 8 passed.
  - `node --check sidepanel.mjs` → OK.
- **Files:** `extension/sidepanel.js`, `e2e/tests/conversation.spec.js`, `e2e/tests/fake-server.js`.
