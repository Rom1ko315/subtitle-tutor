# Task 7b и K1 — `wave-c`

Статус **DONE_WITH_CONCERNS**. Исправления второго раунда готовы. На живом YouTube пять прямых чтений из пяти вернули пустое тело. Интеграционный прогон в этой среде упёрся в FFmpeg и готовность Whisper.

## Чек-лист брифа

- [x] Бриф и проектные ограничения сверены. В основном плане есть Global constraints и два блока Overrides. Findings, Review Focus и Interfaces сверены по плану текущего загрузчика — `docs/plans/2026-12-06-rework-v2-impl.md:21`, `:415`, `docs/plans/2026-12-08-translation-context.md:25`, `:63`, `:235`.
- [x] Порт `18bf558` сохраняет серверные правила, поток content.js и фоновой очереди. Клиент отправляет PATCH по `[путь вне проекта]` — `subtitle-tutor/extension/content.js:1384`, `subtitle-tutor/extension/background.js:175`, `subtitle-tutor/server/learning/marks.js:82`.
- [x] `alt_text TEXT` и `alt_source TEXT` добавляются внутри транзакции после проверки столбцов. Старые строки сохраняются — `subtitle-tutor/server/learning/db.js:63`, `subtitle-tutor/server/test/marks.test.js:111`.
- [x] `PATCH [путь вне проекта] {text, prev, next, source}` заполняет только пустой основной текст. Маршрут по clientId использует тот же запрос. Повторная доставка сохраняет первое заполнение, время и URL — `subtitle-tutor/server/learning/marks.js:19`, `:88`, `subtitle-tutor/server/test/marks.test.js:153`.
- [x] `{alt_text, alt_source}` принимается один раз независимо от состояния основного текста. Допустимые значения `alt_source` — `youtube` и `youtube-asr` — `subtitle-tutor/server/learning/marks.js:9`, `:26`, `:69`, `subtitle-tutor/server/test/marks.test.js:167`.
- [x] Сообщение `yt-mark-lines {videoId, t, requestId}` возвращает реплику и двух соседей в `yt-mark-lines-result`. Ответ привязан к запросу и текущему видео — `subtitle-tutor/extension/yt_main.js:367`, `:434`, `subtitle-tutor/extension/content.js:1332`.
- [x] Текущий загрузчик использует `captionTracks` и `chooseTrack`. Авторская дорожка приоритетна, ASR используется при её отсутствии. Для английского аудио берётся английский, правило M1 распространяется на остальные языки — `subtitle-tutor/extension/yt_main.js:179`, `:378`, `:399`, `subtitle-tutor/server/test/yt-overlay.test.js:154`.
- [x] Сначала переиспользуется транскрипт языка аудио, удерживаемый режимом предложений или оверлеем. Затем используется прямой `fetchTrack`, успешное чтение с индексом реплик кешируется по видео — `subtitle-tutor/extension/yt_main.js:309`, `:349`, `:381`, `:394`.
- [x] Маршрут метки при `marks.lateTextViaPlayer:false` использует прямое чтение. В соответствии с уточнением Wave C явный `true` допускает один переход к `fetchThroughPlayer` после неудачного прямого чтения. Режим предложений продолжает использовать `readTrack` — `subtitle-tutor/server/config.json:15`, `subtitle-tutor/extension/yt_main.js:252`, `:411`, `subtitle-tutor/server/test/yt-overlay.test.js:245`, `:271`.
- [x] При отсутствии дорожки, пустом ответе или пропуске между репликами остаётся исходная метка с временем и URL. Обогащение фоновое, без UI и цикла повторов — `subtitle-tutor/extension/yt_main.js:376`, `:387`, `:411`, `subtitle-tutor/extension/content.js:1359`, `subtitle-tutor/e2e/tests/marks.spec.js:54`.
- [x] После успешной постановки метки YouTube в очередь `source:'none'` отправляет `text`, `prev`, `next` и `source:'youtube-late'` — `subtitle-tutor/extension/content.js:1362`, `:1381`, `subtitle-tutor/e2e/tests/marks.spec.js:8`.
- [x] После успешной постановки метки `source:'asr'` отправляет отличающуюся реплику в `alt_text` с `alt_source:'youtube'|'youtube-asr'` — `subtitle-tutor/extension/content.js:1368`, `subtitle-tutor/e2e/tests/marks.spec.js:65`.
- [x] Content передаёт POST и PATCH в background. Очередь в `chrome.storage.session` выполняет PATCH после исходной метки. Сервер принимает PATCH в CORS и слушает loopback — `subtitle-tutor/extension/background.js:175`, `:193`, `subtitle-tutor/server/server.js:46`, `:502`.
- [x] Повторное распознавание сцены Whisper при открытии остаётся за пределами 7b. Обогащение работает по дорожкам YouTube — `subtitle-tutor/extension/yt_main.js:367`, `subtitle-tutor/extension/content.js:1343`.
- [x] Чистая `markTranscriptContext` переиспользует `markNeighbours`. Тесты покрывают реплику, соседей, пустую дорожку и паузу — `subtitle-tutor/extension/lib/cues.js:54`, `subtitle-tutor/server/test/cues-lib.test.js:13`.
- [x] Серверные тесты покрывают миграцию прежнего ряда, защиту заполненного текста, однократный alt и ошибочные запросы — `subtitle-tutor/server/test/marks.test.js:111`, `:153`, `:167`, `:183`.
- [x] Chromium на локальной `video.html` проверяет метку при пустом оверлее, заглушку ответа `yt-mark-lines` и PATCH того же clientId — `subtitle-tutor/e2e/tests/marks.spec.js:8`.
- [x] K1 ограничен e2e. Chromium CDP посылает доверенные события `KeyC/с`, `KeyT/е`, `KeyM/ь`. Проверяются субтитры, перевод и сохранение метки — `subtitle-tutor/e2e/tests/marks.spec.js:133`.
- [x] Диагностика различает `reuse|direct|player|none`. Замер пустых прямых ответов на живом YouTube проведён перед C1. Результат и выбор флага приведены ниже — `subtitle-tutor/server/server.js:473`, раздел «C1».
- [x] Тесты изолированы от профиля пользователя. Рабочее дерево оставлено контроллеру для коммита, без тега и пуша — `subtitle-tutor/server/test/marks.test.js:17`, `subtitle-tutor/server/test/helpers/server.js:13`, раздел «Проверки».

## Fix round

- [x] **M1.** Фильтр языка аудио применяется к прямому чтению и переиспользованию. После смены видео или аудиодорожки старый ответ отбрасывается. PATCH для основной и альтернативной реплики передаёт `lang`, SQLite сохраняет его в `text_lang` или `alt_lang` — `subtitle-tutor/extension/yt_main.js:363`, `:386`, `subtitle-tutor/extension/content.js:1362`, `subtitle-tutor/server/learning/db.js:63`, `subtitle-tutor/server/learning/marks.js:19`, `subtitle-tutor/e2e/tests/marks.spec.js:65`.
- [x] **M2.** Сравнение приводит строки к одному регистру, удаляет пунктуацию, схлопывает пробелы и проверяет вхождение последовательности слов в реплику или `prev + cue + next` с обеих сторон. Тесты покрывают регистр и пунктуацию, четырёхсловный фрагмент внутри реплики Whisper и отличающуюся реплику — `subtitle-tutor/extension/lib/cues.js:67`, `subtitle-tutor/server/test/cues-lib.test.js:31`, `subtitle-tutor/e2e/tests/marks.spec.js:65`.
- [x] **M3.** Один фоновый POST на clientId содержит `mark: none|asr`, `source: reuse|direct|player|none` и `reason: ok|no_track|empty|no_cue|changed|timeout|wrong_lang|flag_off`. `flag_off` означает, что прямое чтение оказалось пустым и настройка оставила fallback выключенным. `ok` означает получение подходящей реплики, в том числе когда сравнение затем исключило дубликат. Сбой отправки диагностики пропускается без повторов и ожидания в очереди меток — `subtitle-tutor/extension/content.js:1343`, `subtitle-tutor/extension/background.js:375`, `subtitle-tutor/server/server.js:473`, `subtitle-tutor/server/test/marks.test.js:199`, `subtitle-tutor/e2e/tests/marks.spec.js:54`.
- [x] **M4.** При пустом ответе, исключении и таймауте удаляется обещание прямого чтения. Для видео остаётся отметка о 60-секундной задержке. По её истечении следующая метка может запустить общий запрос — `subtitle-tutor/extension/yt_main.js:205`, `:336`, `:349`, `subtitle-tutor/server/test/yt-overlay.test.js:315`, `:336`.
- [x] **M5.** `markTranscriptContext(track, t, graceSec = 2)` в паузе выбирает последнюю закончившуюся реплику и её соседей. Проверены 0.4, 1.9, 2.0 и 2.5 с — `subtitle-tutor/extension/lib/cues.js:54`, `subtitle-tutor/server/test/cues-lib.test.js:19`.
- [x] **m1.** Метка дожидается уже запущенного совместного чтения дорожки нужного языка, включая дорожку режима предложений — `subtitle-tutor/extension/yt_main.js:309`, `:381`, `:394`, `subtitle-tutor/server/test/yt-overlay.test.js:203`.
- [x] **m2.** Навигация обновляет порядок кеша. Хранятся записи не более трёх последних видео, даже если на новом видео метку ещё не ставили — `subtitle-tutor/extension/yt_main.js:330`, `:439`, `subtitle-tutor/server/test/yt-overlay.test.js:356`.
- [x] **m3.** Среди переданных значений `source` основной PATCH принимает только `youtube-late` — `subtitle-tutor/server/learning/marks.js:61`, `subtitle-tutor/server/test/marks.test.js:183`.

## Проверки

Из `subtitle-tutor/server`:

| Команда | Итог |
| --- | --- |
| `node --test test/cues-lib.test.js test/injection.test.js test/marks.test.js test/yt-overlay.test.js` | Промежуточный прогон — 45 passed, 0 failed, 0 skipped. |
| `npm test \| Select-Object -Last 12; exit $LASTEXITCODE` | Финальный прогон — 263 passed, 0 failed, 0 skipped. |
| `npm run test:integration` | 2 passed, 2 failed, 2 skipped. `GET /health` прошёл. В тестах декодирования WebM/Opus и AAC FFmpeg не запустился. В обоих сценариях распознавания Whisper не стал готов за 60 с. |

Перед финальными серверными прогонами заданы отдельные пути. В команде ниже использовано `isolated-unit-7b-` для unit и `isolated-integration-7b-` для интеграции.

```powershell
[путь вне проекта] = Join-Path (Get-Location) ('../../.superpowers/isolated-unit-7b-' + [guid]::NewGuid())
[путь вне проекта] = Join-Path [путь вне проекта] 'logs'
```

Запуск найденного сервером FFmpeg проверен отдельно с изолированным `ST_DATA_DIR`. Результат `{"status":null,"error":"ENOENT"}`.

```powershell
[путь вне проекта] = Join-Path (Get-Location) ('../../.superpowers/isolated-ffmpeg-7b-' + [guid]::NewGuid())
node -e "const cmd = require('./local/media').ffmpeg(); const run = require('node:child_process').spawnSync(cmd, ['-version'], { windowsHide: true }); console.log(JSON.stringify({status:run.status,error:run.error?.code}));"
```

Из `subtitle-tutor/e2e` использован Chromium из существующего локального кеша.

```powershell
[путь вне проекта] = Join-Path (Get-Location) 'node_modules/.cache/task-7b-playwright'
npx playwright test tests/marks.spec.js --grep 'late caption patch|Russian audio'
npx playwright test
```

Промежуточный целевой прогон — 2 passed, 0 failed. Финальный e2e — 28 passed, 0 failed, 1 skipped за 2.3 минуты. Пропущен сценарий на реальном Whisper, включаемый через `ST_E2E_REAL=1`.

Из корня репозитория. Все 13 JavaScript-файлов задачи прошли проверку синтаксиса. Изменённые JS-файлы являются классическими скриптами или CommonJS.

```powershell
$files = @(git -c core.safecrlf=false diff --name-only -- 'subtitle-tutor/*.js')
foreach ($file in $files) { node --check $file; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
git -c core.safecrlf=false diff --check -- subtitle-tutor
```

## Файлы и сообщение коммита

В рабочем дереве 15 файлов задачи и этот отчёт. В Fix round изменены 12 из этих файлов и отчёт.

- `subtitle-tutor/extension/` — `background.js`, `content.js`, `lib/cues.js`, `manifest.json`, `yt_main.js`.
- `subtitle-tutor/server/` — `config.json`, `learning/db.js`, `learning/marks.js`, `server.js`.
- `subtitle-tutor/server/test/` — `cues-lib.test.js`, `injection.test.js`, `marks.test.js`, `yt-overlay.test.js`.
- `subtitle-tutor/e2e/tests/` — `fake-server.js`, `marks.spec.js`.
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-7b-report.md` — отчёт контроллеру.

Предлагаемое сообщение коммита

```text
Метки YouTube получают текст на языке аудио, проверены хоткеи на русской раскладке
```

## C1

В чистых анонимных контекстах headless Chromium загружены пять публичных видео. Через `addInitScript` подключены рабочие `yt-lang.js`, `cues.js` и `yt_main.js`. После появления дорожек отправлен один `yt-mark-lines` на 90-й секунде каждого видео. Для каждого из пяти запросов `[путь вне проекта]` получены HTTP 200 и 0 байт. Во всех пяти ответах MAIN пришли `source:none` и `reason:empty`. Прямое чтение дало 0 из 5 реплик.

| Публичное видео | Английские дорожки | Прямой ответ |
| --- | --- | --- |
| `iG9CE55wbtY` | Авторская и ASR | HTTP 200, 0 байт |
| `arj7oStGLkU` | Авторская и ASR | HTTP 200, 0 байт |
| `Ks-_Mh1QhMc` | Авторская и ASR | HTTP 200, 0 байт |
| `aircAruvnKk` | Авторская и ASR | HTTP 200, 0 байт |
| `zjkBMFhNj_g` | ASR | HTTP 200, 0 байт |

Выбор на C1 — оставить `marks.lateTextViaPlayer:false` и при пустом прямом ответе сохранять время и URL либо включить `true`, чтобы разрешить попытку через плеер с возможной краткой вспышкой родных субтитров. Выборка относится к анонимному Chromium. В обычном Chrome контроллеру стоит повторить первые метки на свежих страницах с выключенным оверлеем, отдельно проверить `reuse` после загрузки режима предложений и видимость родных субтитров при явном `true`. Для доли пустых прямых ответов в диагностике брать первые метки на свежих страницах с дорожкой и учитывать `flag_off` отдельно от `no_track`, `no_cue` и `timeout`.

Контроллеру также нужен интеграционный прогон со штатными FFmpeg и CUDA Whisper. В песочнице первый недоступен, второй не стал готов за 60 с.
