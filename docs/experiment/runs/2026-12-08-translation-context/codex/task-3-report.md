# Task 3 — перевод субтитров YouTube по Alt+T

## Fix round 3

- [x] **R1.** После числа «г.» завершает предложение перед прописной буквой и сохраняет его перед строчной. Правило работает с пробелом и без него. В «в г. Москве» разрыва нет. `subtitle-tutor/extension/lib/sentences.js:18`, `subtitle-tutor/server/test/sentences-lib.test.js:100`.
- [x] **R2.** «тыс.», «млн.», «млрд.» защищают точку перед строчной буквой и цифрой. Перед прописной буквой начинается новое предложение. `subtitle-tutor/extension/lib/sentences.js:17`, `subtitle-tutor/server/test/sentences-lib.test.js:97`, `subtitle-tutor/server/test/sentences-lib.test.js:106`.
- [x] **R3.** Пустой ответ с любым значением `unsure`, исчерпание повторов после ошибок и HTTP 400 сохраняют показанный непустой перевод. Сохранённый `unsure` остаётся исключённым из `before`. Двуязычный тест проверяет отображение, завершение повторов и контекст следующего запроса. `subtitle-tutor/extension/content.js:1111`, `subtitle-tutor/extension/content.js:1124`, `subtitle-tutor/extension/content.js:1137`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:235`.

### Проверки раунда 3

| Рабочий каталог | Точная команда | Итог |
| --- | --- | --- |
| `subtitle-tutor/server` | `node --test --test-reporter=dot test/sentences-lib.test.js test/sentence-mode-lib.test.js` | До исправлений 51 passed, 9 failed. |
| `subtitle-tutor/server` | `npm test -- --test-reporter=dot` | 230 passed, 0 failed, 0 skipped. |
| `subtitle-tutor/server` | `npm test \| Select-Object -Last 10; exit $LASTEXITCODE` | Итоговый полный прогон 230 passed, 0 failed, 0 skipped. |
| `subtitle-tutor/e2e` | `[путь вне проекта]) 'node_modules/.cache/ms-playwright'; npm test -- overlay.spec.js --output test-results/task-3-fix-round-3` | 16 passed, 0 failed, 0 skipped. |
| Корень репозитория | `git diff --check` | Код 0. |

Все шесть проверок синтаксиса из корня завершились с кодом 0.

```powershell
node --check subtitle-tutor/extension/content.js
node --check subtitle-tutor/extension/lib/sentences.js
node --check subtitle-tutor/extension/yt_main.js
node --check subtitle-tutor/extension/bg-asr.js
node --check subtitle-tutor/server/test/sentence-mode-lib.test.js
node --check subtitle-tutor/server/test/sentences-lib.test.js
```

Файлы раунда 3

- `subtitle-tutor/extension/lib/sentences.js`
- `subtitle-tutor/extension/content.js`
- `subtitle-tutor/server/test/sentences-lib.test.js`
- `subtitle-tutor/server/test/sentence-mode-lib.test.js`
- `.superpowers/sdd/2026-12-08-translation-context/task-3-report.md` (вне Git)

Предлагаемое сообщение коммита

`Перевод по Alt+T: границы после сокращений и сохранение перевода при повторе`

Для проверки на реальном YouTube остаётся сценарий с непустым `unsure` и пустым или ошибочным ответом модели на повтор. Перевод должен оставаться видимым при повторном входе в предложение после перемотки. Остальные сценарии перечислены ниже.

## Чек-лист брифа

- [x] Обрабатывать `yt-translation-request {videoId, requestId}` и отвечать `yt-translation-transcript {videoId, requestId, lang, kind, lines, error?}`. `subtitle-tutor/extension/yt_main.js:272`, `subtitle-tutor/extension/yt_main.js:312`, `subtitle-tutor/extension/content.js:1429`.
- [x] Выбирать дорожку для аудио через `chooseTrack(tracks, audioLang(response))` с приоритетом ручной над ASR для языка аудио. `subtitle-tutor/extension/yt_main.js:176`, `subtitle-tutor/extension/yt_main.js:283`, `subtitle-tutor/server/test/yt-overlay.test.js:74`.
- [x] Принимать только EN/RU для режима предложений и возвращать двухбуквенный язык, вид дорожки и строки либо ошибку. `subtitle-tutor/extension/yt_main.js:285`, `subtitle-tutor/extension/yt_main.js:297`.
- [x] Использовать те же восемь повторов ожидания дорожек по 500 мс и `readTrack` с имеющимся обходом PO-токена. `subtitle-tutor/extension/yt_main.js:210`, `subtitle-tutor/extension/yt_main.js:240`, `subtitle-tutor/extension/yt_main.js:277`.
- [x] Хранить `sentenceMode` в `subVideo` с полями `requestId`, `lang`, `sentences`, `done: Map`, `retryAt: Map` и `busy`. `subtitle-tutor/extension/content.js:711`, `subtitle-tutor/extension/content.js:1021`.
- [x] Запрашивать транскрипт YouTube при совместном включении перевода и субтитров в любом порядке. `subtitle-tutor/extension/content.js:641`, `subtitle-tutor/extension/content.js:739`, `subtitle-tutor/extension/content.js:967`, `subtitle-tutor/e2e/tests/overlay.spec.js:244`.
- [ ] Буквально один запрос транскрипта на видео. Предыдущая правка H3 разрешила до двух повторов после ошибки по переключению. `subtitle-tutor/extension/content.js:1028`, `subtitle-tutor/e2e/tests/overlay.spec.js:249`.
- [x] Если оверлей показывает английскую авторскую дорожку, собрать предложения из её строк. Переиспользовать чтение той же дорожки, если `chooseTrack` выбрал её как запасную. `subtitle-tutor/extension/content.js:1034`, `subtitle-tutor/extension/yt_main.js:291`, `subtitle-tutor/server/test/yt-overlay.test.js:95`.
- [x] Игнорировать ответы для другого видео, устаревшего запроса и уже завершённого запроса. `subtitle-tutor/extension/content.js:1017`, `subtitle-tutor/extension/content.js:1060`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:92`.
- [x] Оставлять построчный перевод при ожидании, ошибке, пустом или несовместимом транскрипте. Ошибка транскрипта проходит без уведомления. `subtitle-tutor/extension/content.js:967`, `subtitle-tutor/extension/content.js:1060`, `subtitle-tutor/extension/content.js:1074`, `subtitle-tutor/e2e/tests/overlay.spec.js:249`.
- [x] Предзагружать от текущего времени через `nextToTranslate` на 60 секунд, пропуская готовые предложения и предложения с ещё не истекшей задержкой повтора. `subtitle-tutor/extension/content.js:1090`.
- [x] Общий слот фонового запроса для обоих режимов принадлежит одному `subVideo`, включая ожидание ответа после перемотки. `subtitle-tutor/extension/content.js:1093`, `subtitle-tutor/extension/content.js:1101`, `subtitle-tutor/extension/content.js:1151`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:248`.
- [x] Передавать в `before` до двух предыдущих предложений по порядку, если есть непустой перевод без `unsure`, и в `after` до одного следующего предложения. `subtitle-tutor/extension/content.js:1107`, `subtitle-tutor/e2e/tests/overlay.spec.js:260`.
- [x] Передавать `title` и `channel` из метаданных того же видео, `from` из языка транскрипта и противоположный `to`. `subtitle-tutor/extension/content.js:1114`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:235`.
- [x] Отправлять `cs:translate-sentence` через фоновый скрипт на локальный `POST [путь вне проекта]` с таймаутом 28 с. `subtitle-tutor/extension/bg-asr.js:269`, `subtitle-tutor/extension/background.js:50`.
- [x] Сохранять и показывать ответ `unsure`, повторять его через 20 с, в том числе если ответ для речи пустой. Пустой ответ без `unsure` завершает повтор и сохраняет предыдущий показанный перевод, если он есть. `subtitle-tutor/extension/content.js:1012`, `subtitle-tutor/extension/content.js:1090`, `subtitle-tutor/extension/content.js:1123`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:200`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:241`.
- [x] Использовать локализованные уведомления `local_busy`, `local_low_memory` и `local_down` для ошибки первого запроса по H2. После первого запроса ошибка вызывает ограниченный повтор, а HTTP 400 завершает предложение без уведомления. `subtitle-tutor/extension/content.js:1122`, `subtitle-tutor/extension/content.js:1233`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:131`.
- [x] После перемотки выбирать следующее предложение от новой позиции. Ответ уже отправленного запроса сохраняется по исходному индексу, пока видео, режим и поколение перевода актуальны. `subtitle-tutor/extension/content.js:1092`, `subtitle-tutor/extension/content.js:1122`, `subtitle-tutor/e2e/tests/overlay.spec.js:267`.
- [x] Останавливать новые запросы предложений, если перевод выключен, субтитры выключены, вкладка скрыта, видео сменилось или кадр потерял право рисовать субтитры. При возвращении вкладки возобновлять проверку. `subtitle-tutor/extension/content.js:950`, `subtitle-tutor/extension/content.js:967`, `subtitle-tutor/extension/content.js:1047`, `subtitle-tutor/extension/content.js:1093`, `subtitle-tutor/extension/content.js:1482`.
- [x] Показывать перевод `sentenceAt(sentences, currentTime)` под оригиналом. До первого ответа показывать пустую строку. `subtitle-tutor/extension/content.js:945`, `subtitle-tutor/extension/content.js:968`, `subtitle-tutor/extension/content.js:1098`.
- [ ] Буквальная независимость от источника оригинала. Принятая в H1 реализация использует авторские предложения при авторском оригинале и включает режим предложений для Whisper при совпадении языка. `subtitle-tutor/extension/content.js:1034`, `subtitle-tutor/extension/content.js:1074`.
- [x] Сохранять построчный режим Task 1 в качестве fallback и на обычном `video.html` с включённым переводом. `subtitle-tutor/extension/content.js:973`, `subtitle-tutor/extension/content.js:1151`, `subtitle-tutor/e2e/tests/overlay.spec.js:116`, `subtitle-tutor/e2e/tests/overlay.spec.js:176`.
- [x] По `translationsResetAt` очищать `done`, `retryAt` и состояния повторов, а ответы до сброса игнорировать. `subtitle-tutor/extension/content.js:599`, `subtitle-tutor/extension/content.js:1122`, `subtitle-tutor/e2e/tests/overlay.spec.js:277`.
- [x] При SPA-переходе заводить новое состояние видео, сохранять переключатель Alt+T и отбрасывать поздние ответы старого видео. `subtitle-tutor/extension/content.js:566`, `subtitle-tutor/extension/content.js:699`, `subtitle-tutor/extension/content.js:1060`, `subtitle-tutor/extension/content.js:1122`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:248`.
- [x] Покрыть изменённую сегментацию и состояние перевода двуязычными юнит-тестами. `subtitle-tutor/server/test/sentences-lib.test.js:87`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:72`, `subtitle-tutor/server/test/yt-overlay.test.js:73`.
- [x] Проверить в Playwright построчный fallback и сценарии YouTube с локальными фикстурами, перечислить оставшиеся проверки на реальном YouTube. `subtitle-tutor/e2e/tests/overlay.spec.js:116`, `subtitle-tutor/e2e/tests/overlay.spec.js:183`, раздел «Проверка в реальном браузере» ниже.
- [x] Запустить серверный `npm test` и `node --check` для всех изменённых классических скриптов и тестов. Результаты и команды в разделе «Тесты».

## Fix round

- [x] **H1** — английские авторские строки поставляют собственные предложения даже при русской аудиодорожке. Для Whisper язык сверяется с `streamLang` при каждом рендере. Тест меняет язык потока и подставляет позднюю авторскую дорожку в обоих направлениях. Playwright проверяет видео с русским аудио и двумя ручными дорожками. `subtitle-tutor/extension/content.js:794`, `subtitle-tutor/extension/content.js:1034`, `subtitle-tutor/extension/content.js:1074`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:73`, `subtitle-tutor/e2e/tests/overlay.spec.js:187`.
- [x] **H2** — уведомление и выключение Alt+T доступны только при первой неудаче запроса предложения для видео и пустой `done`. Поздние ошибки дают 20 с задержки, до двух повторов, затем сохраняют пустой результат. HTTP 400 сохраняет пустой результат сразу. Текст обрезается по границе слова до 600 UTF-16 единиц, а один токен длиннее лимита ограничивается по длине без висячей ведущей суррогатной части. `subtitle-tutor/extension/content.js:1081`, `subtitle-tutor/extension/content.js:1104`, `subtitle-tutor/extension/content.js:1133`, `subtitle-tutor/extension/background.js:50`, `subtitle-tutor/extension/bg-asr.js:275`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:131`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:173`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:235`, `subtitle-tutor/e2e/tests/overlay.spec.js:258`.
- [x] **H3** — `need_cc`, `no_captions`, `video_changed` и таймаут 25 с оставляют построчный режим. Только следующий запуск Alt+T или включение субтитров при активном Alt+T разрешает повтор, максимум два на видео. Playwright запускает повтор Alt+T для EN и Alt+C для RU. `subtitle-tutor/extension/content.js:650`, `subtitle-tutor/extension/content.js:741`, `subtitle-tutor/extension/content.js:1028`, `subtitle-tutor/extension/content.js:1049`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:92`, `subtitle-tutor/e2e/tests/overlay.spec.js:249`.
- [x] **H4** — в полёте `retryAt` остаётся на месте, временная ошибка продлевает задержку, успешный ответ закрывает повтор. При исчерпании лимита и HTTP 400 повтор завершается с сохранением показанного перевода по R3. `subtitle-tutor/extension/content.js:1101`, `subtitle-tutor/extension/content.js:1137`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:200`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:241`.
- [x] **H5** — пустой `unsure: true` для речи получает повтор, пустой `unsure: false` завершает предложение. Покрыто юнит-тестами для EN→RU и RU→EN и браузерной фикстурой с цензурированной репликой. `subtitle-tutor/extension/content.js:1123`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:200`, `subtitle-tutor/e2e/tests/overlay.spec.js:207`, `subtitle-tutor/e2e/tests/overlay.spec.js:269`.
- [x] **H6** — готовые авторские строки переиспользуются в content script. Для параллельного запроса той же дорожки MAIN переиспользует promise чтения, поэтому запасной путь через плеер запускается один раз. `subtitle-tutor/extension/content.js:1034`, `subtitle-tutor/extension/yt_main.js:291`, `subtitle-tutor/server/test/yt-overlay.test.js:95`, `subtitle-tutor/e2e/tests/overlay.spec.js:280`.
- [x] **H7** — независимый слот нового `subVideo` доступен, пока старый запрос в полёте. Тест завершает старый запрос первым и проверяет, что он не пишет ответ и не освобождает слот нового видео. `subtitle-tutor/extension/content.js:699`, `subtitle-tutor/extension/content.js:1093`, `subtitle-tutor/extension/content.js:1120`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:248`.
- [x] **H8** — `before` включает только непустые переводы без `unsure`, включая случай, когда повтор всё ещё помечен `unsure`. `subtitle-tutor/extension/content.js:1107`, `subtitle-tutor/server/test/sentence-mode-lib.test.js:200`, `subtitle-tutor/e2e/tests/overlay.spec.js:260`.
- [x] **H9** — удалено «им.» из исключений, защищены «тыс.», «млн.», «млрд.», «г.», «ул.» и `approx. 5`. Исправлены границы после `plan B.` и `1st.`. EN/RU тесты проверяют одиночные инициалы в допустимом контексте. В тесте сохранено известное разбиение `U.S. Army`. `subtitle-tutor/extension/lib/sentences.js:13`, `subtitle-tutor/extension/lib/sentences.js:22`, `subtitle-tutor/extension/lib/sentences.js:66`, `subtitle-tutor/server/test/sentences-lib.test.js:87`.

## Тесты

| Рабочий каталог | Точная команда | Результат |
| --- | --- | --- |
| `subtitle-tutor/server` | `node --test test/sentence-mode-lib.test.js test/sentences-lib.test.js test/yt-overlay.test.js test/overlay-translation.test.js` | Итог 65 passed, 0 failed, 0 skipped. В первом прогоне 64 passed, 1 failed. Фикстура с двумя ASR-дорожками теперь указывает активную аудиодорожку для проверки приоритета. |
| `subtitle-tutor/server` | `npm test` | 222 passed, 0 failed, 0 skipped. |
| `subtitle-tutor/e2e` | `[путь вне проекта]) 'node_modules/.cache/ms-playwright'; npm test -- overlay.spec.js` | Первый прогон 11 passed, 5 failed. Тестовый таймкод склеивал реплику с цензурой с предложением для HTTP 400. Между ними добавлена пауза. |
| `subtitle-tutor/e2e` | `[путь вне проекта]) 'node_modules/.cache/ms-playwright'; npm test -- overlay.spec.js --output test-results/task-3-fix` | 16 passed, 0 failed, 0 skipped. |
| Корень репозитория | `git diff --check` | Код 0. |

Из корня репозитория выполнены следующие проверки синтаксиса. Все десять завершились с кодом 0.

```powershell
node --check subtitle-tutor/e2e/tests/fake-server.js
node --check subtitle-tutor/e2e/tests/overlay.spec.js
node --check subtitle-tutor/extension/background.js
node --check subtitle-tutor/extension/bg-asr.js
node --check subtitle-tutor/extension/content.js
node --check subtitle-tutor/extension/lib/sentences.js
node --check subtitle-tutor/extension/yt_main.js
node --check subtitle-tutor/server/test/sentence-mode-lib.test.js
node --check subtitle-tutor/server/test/sentences-lib.test.js
node --check subtitle-tutor/server/test/yt-overlay.test.js
```

## Файлы

- `subtitle-tutor/extension/content.js` — выбор источника, запросы транскрипта, повторы перевода, рендер и состояние на видео.
- `subtitle-tutor/extension/yt_main.js` — выбор и переиспользование текста дорожки для транскрипта.
- `subtitle-tutor/extension/background.js` и `subtitle-tutor/extension/bg-asr.js` — локальный маршрут, контекст и передача HTTP-статуса.
- `subtitle-tutor/extension/lib/sentences.js` — границы предложений после сокращений, инициалов и порядковых числительных.
- `subtitle-tutor/server/test/sentence-mode-lib.test.js`, `subtitle-tutor/server/test/sentences-lib.test.js` и `subtitle-tutor/server/test/yt-overlay.test.js` — юнит-тесты.
- `subtitle-tutor/e2e/tests/overlay.spec.js` и `subtitle-tutor/e2e/tests/fake-server.js` — локальные браузерные сценарии.
- `.superpowers/sdd/2026-12-08-translation-context/task-3-report.md` — отчёт, исключённый из Git.

Предлагаемое сообщение коммита

`Перевод по Alt+T: предложения из дорожки оверлея YouTube, повторы и защита при смене видео`

## Проверка в реальном браузере

- [ ] Проверить английские авто-субтитры с оригиналом из Whisper, русскую ручную дорожку с оригиналом из Whisper и русское аудио с английской авторской дорожкой. При смене языка Whisper несовпадающий транскрипт должен вернуть построчный перевод.
- [ ] На видео, где timedtext требует PO-токен, проверить чтение с выключенными и включёнными родными CC. После чтения должна восстановиться предыдущая дорожка. Если запасной выбор совпадает с английской авторской дорожкой, переключение плеера должно произойти один раз.
- [ ] Проверить быстрые перемотки, уход на скрытую вкладку и возврат, сброс переводов и переход Next при активном запросе. Проверить, что следующий ролик отправляет свой запрос, пока предыдущий ещё ждёт ответа.
- [ ] С реальной локальной моделью проверить первое уведомление об ошибке, работу Alt+T после поздних ошибок и ручной повтор транскрипта после включения CC.

## Ограничения и решения

- `U.S. Army` сохраняет границу после `U.S.`. Этот неоднозначный случай указан в тесте H9. `subtitle-tutor/server/test/sentences-lib.test.js:94`.
- По брифу клиента поле `after` теперь передаётся до сервера. В стандартной конфигурации включение следующей реплики в промпт регулирует существующий флаг `translation.sentenceNext` со значением `false`. `subtitle-tutor/extension/content.js:1115`, `subtitle-tutor/extension/bg-asr.js:269`, `subtitle-tutor/server/router.js:275`, `subtitle-tutor/server/config.json:75`.
- Проверки Playwright работают с локальными фикстурами. Реальные YouTube, PO-токены, Whisper и ответы LM Studio остаются в списке выше.

