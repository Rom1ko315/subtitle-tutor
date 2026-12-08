# Task 1. Контекст перевода строк по Alt+T

Статус — **DONE_WITH_CONCERNS**. Исправления находятся в рабочем дереве ветки `diag-memory`. Проверки перевода на подменённой модели проходят в обоих направлениях. Браузерные сценарии и проверка на живых E4B и 12B остаются за контроллером.

## Чек-лист требований

Число строк контекста и правила повторов в шагах 4–7 приведены с учётом уточнений раунда исправлений.

- [x] `suspects(sources, translations, from, to)` экспортируется и возвращает индексы с нуля в порядке входных строк. `subtitle-tutor/server/translate-check.js:69`, `subtitle-tutor/server/translate-check.js:87`.
- [x] `checkOne(source, translation, from, to)` экспортируется для Task 2 и возвращает `empty`, `long`, `short`, `numbers` или `null`. `subtitle-tutor/server/translate-check.js:47`, `subtitle-tutor/server/translate-check.js:87`.
- [x] `router.translateLines({ lines, before = [], after = [], from, to, signal })` возвращает `{ result, provider, fallback, unsure }`. Дополнительный необязательный аргумент `known` передаёт значения кэша внутри окна. `subtitle-tutor/server/router.js:183`, `subtitle-tutor/server/router.js:243`.
- [x] `POST [путь вне проекта]` принимает старое тело `{ lines, from, to }` и необязательные массивы строк `before` и `after`. `subtitle-tutor/server/server.js:314`, `subtitle-tutor/server/test/translate-lines.test.js:102`.
- [x] `POST [путь вне проекта]` очищает кэш строк и возвращает `{ ok: true, lines, sentences: 0 }`. Запросы, начатые до сброса, не наполняют кэш заново. `subtitle-tutor/server/server.js:338`, `subtitle-tutor/server/server.js:356`, `subtitle-tutor/server/test/translate-lines.test.js:235`.
- [x] Панель записывает `chrome.storage.local.translationsResetAt` в миллисекундах. Существующий обработчик оверлея и обработчик панели очищают своё состояние. `subtitle-tutor/extension/content.js:599`, `subtitle-tutor/extension/sidepanel.js:1856`.
- [x] Шаг 1. 44 уникальные корректные пары из `e4b.json`, `12b.json` и вариантов `*-t0*.json` проверяются по отдельности и в пакетах в обоих направлениях. `subtitle-tutor/server/test/translate-check.test.js:10`, `subtitle-tutor/server/test/translate-check.test.js:35`.
- [x] Шаг 1. Все четыре короткие пары из брифа, включая «Ни пуха ни пера!», проходят по отдельности и вместе с шестью новыми числовыми примерами. `subtitle-tutor/server/test/translate-check.test.js:20`, `subtitle-tutor/server/test/translate-check.test.js:25`.
- [x] Шаг 1. Склейка с уходом за границу длины и пустой последней строкой, слишком длинный и слишком короткий ответы, пропуск числа 100 и пустой ответ проверяются в обоих направлениях. `subtitle-tutor/server/test/translate-check.test.js:67`, `subtitle-tutor/server/test/translate-check.test.js:123`.
- [x] Шаг 1. Повтор из случая 4:39–4:45 и его аналог для RU→EN помечаются, подлинный повтор исходной строки проходит. `subtitle-tutor/server/test/translate-check.test.js:133`.
- [x] Шаг 2. До реализации проверка дала `MODULE_NOT_FOUND` для `../translate-check`. Это результат первоначального раунда. `.superpowers/sdd/2026-12-08-translation-context/task-1-round1-report.bak:18`.
- [x] Шаг 3. Сохранены пороги длины `tr.length > k * src.length + 15` с `k = 1.6` для →RU и `1.5` для →EN, минимум `0.35 * src.length - 5`. `subtitle-tutor/server/translate-check.js:47`.
- [x] Шаг 3. Целые группы цифр сравниваются после удаления разделителей разрядов. Учитываются обычные преобразования времени, дат, номеров веков и коротких числительных. Отсутствие неподтверждённого числа вызывает повтор. `subtitle-tutor/server/translate-check.js:17`, `subtitle-tutor/server/router.js:231`.
- [x] Шаг 3. Пороги Жаккара ≥ 0,5 для переводов с минимум четырьмя основами у каждого и < 0,3 для исходников. Основа состоит из первых пяти букв слова длиной от четырёх букв в нижнем регистре. `subtitle-tutor/server/translate-check.js:58`, `subtitle-tutor/server/translate-check.js:69`.
- [x] Шаг 3. Строки без букв и отдельные ремарки в квадратных скобках пропускаются проверкой. `subtitle-tutor/server/translate-check.js:3`, `subtitle-tutor/server/test/translate-check.test.js:123`.
- [x] Шаг 4. Первый вызов передаёт контекст до окна, целевые строки и контекст после окна единым списком `N. text`. В ответ попадают только переводы целевых номеров. `subtitle-tutor/server/router.js:185`.
- [x] Шаг 4. Точный новый промпт из F1 фиксирует границы по времени, запрещает склейки, перенос слов и пропуск номеров, затем добавляет `idiomRule(from, to)` и формат `N. translation`. Температура всех вызовов равна `0`. `subtitle-tutor/server/prompts.js:201`, `subtitle-tutor/server/router.js:199`.
- [x] Шаг 4. После первого вызова `suspects` определяет строки для последовательных повторов. Каждую целевую строку можно повторить один раз. В повторе передаются ближайшая предыдущая строка, цель и ближайшая следующая строка, если соседи существуют. `subtitle-tutor/server/router.js:209`, `subtitle-tutor/server/router.js:222`.
- [x] Шаг 4. Максимум три повтора и до 8 с с начала первого повтора. При успешной перепроверке результат заменяется. При сохраняющейся ошибке, повторном дублировании или прерванном повторе сохраняется первоначальный ответ с `unsure` с учётом исключения для `numbers`. `subtitle-tutor/server/router.js:217`, `subtitle-tutor/server/router.js:239`, `subtitle-tutor/server/test/translate-lines.test.js:146`.
- [x] Шаг 5. Контекст ограничен двумя строками с каждой стороны и 400 символами на строку. Ближайшие к окну закэшированные строки имеют приоритет перед контекстом из тела запроса. `subtitle-tutor/server/server.js:319`, `subtitle-tutor/server/server.js:328`.
- [x] Шаг 5. Модель вызывается при промахе кэша. Окно идёт от первого до последнего промаха. Закэшированные строки внутри окна сохраняют позицию, возвращаются из кэша и исключены из проверки и повторов. `subtitle-tutor/server/server.js:321`, `subtitle-tutor/server/router.js:208`, `subtitle-tutor/server/translate-check.js:69`.
- [x] Шаг 5. HTTP-ответ сохраняет `lines`, `provider`, `fallback` и добавляет `unsure` с индексами исходного пакета. Хорошие ответы кэшируются, `unsure` и пустые значения не кэшируются. `subtitle-tutor/server/server.js:343`.
- [x] Шаг 6. Тесты подменяют `lm.chat`, используют временный профиль с отдельной БД и подключаются по loopback. `subtitle-tutor/server/test/translate-lines.test.js:11`, `subtitle-tutor/server/test/translate-lines.test.js:24`, `subtitle-tutor/server/test/translate-lines.test.js:48`.
- [x] Шаг 6. В обоих направлениях проверяются старая форма тела, нумерация контекста, отбрасывание переводов контекста, повтор одной цели с соседями и общий лимит повторов. `subtitle-tutor/server/test/translate-lines.test.js:102`, `subtitle-tutor/server/test/translate-lines.test.js:119`, `subtitle-tutor/server/test/translate-lines.test.js:175`.
- [x] Шаг 6. Повтор идентичного запроса заново вызывает модель для `unsure`, хорошие строки читаются из кэша. Сброс кэша проверяется при завершённом и при незавершённом запросе. `subtitle-tutor/server/test/translate-lines.test.js:102`, `subtitle-tutor/server/test/translate-lines.test.js:133`, `subtitle-tutor/server/test/translate-lines.test.js:235`.
- [x] Шаг 7. Оверлей берёт первую доступную цель и до четырёх следующих строк, добавляет до двух исходных строк до и после независимо от наличия их переводов. Строки без речи исключаются из целей и контекста. `subtitle-tutor/extension/content.js:993`, `subtitle-tutor/extension/content.js:1020`.
- [x] Шаг 7. Одновременно выполняется один запрос. Перевод `unsure` виден сразу и допускает один повтор, пустой ответ допускает два. Выдержка 20 с. По достижении лимита результат окончателен до сброса. Пустая строка в кэш перевода не записывается. На паузе повтор запускается при повторном показе строки, во время воспроизведения повтор доступен по истечении выдержки. `subtitle-tutor/extension/content.js:952`, `subtitle-tutor/extension/content.js:996`, `subtitle-tutor/extension/content.js:1039`.
- [x] Шаг 7. Сброс очищает переводы и попытки, затем вызывает `renderOverlay()`. Ответ из предыдущего поколения или другого видео игнорируется. `subtitle-tutor/extension/content.js:599`, `subtitle-tutor/extension/content.js:1035`.
- [x] Шаг 7. `bg-asr.js` передаёт `before` и `after` в локальный запрос в обоих направлениях. Старые вызовы без этих полей продолжают работать. `subtitle-tutor/extension/bg-asr.js:263`, `subtitle-tutor/server/test/bg-asr.test.js:169`.
- [x] Шаг 8. Кнопка в `#settings` имеет подписи «Сбросить переводы» и «Reset translations» и подсказки «если перевод под субтитрами неверный и не исправляется» и «if a translation under the subtitles is wrong and stays wrong». `subtitle-tutor/extension/sidepanel.html:132`, `subtitle-tutor/extension/i18n.js:68`, `subtitle-tutor/extension/i18n.js:192`.
- [x] Шаг 8. Клик делает `POST [путь вне проекта]`, записывает `Date.now()`, очищает `transCache`, `lineTranslations` и состояние повторов. Строка статуса показывает количество удалённых записей или локализованную ошибку запроса. `subtitle-tutor/extension/sidepanel.js:1368`, `subtitle-tutor/extension/sidepanel.js:1858`.
- [x] Шаг 9. Существующий e2e проверяет новое тело. Четыре новых сценария в обоих направлениях проверяют контекст 2+2, показ `unsure`, пределы повторов, паузу, воспроизведение, исключение неречевых строк и новый запрос после сброса панели. В копии расширения тестовая выдержка — 1 с. `subtitle-tutor/e2e/tests/overlay.spec.js:81`, `subtitle-tutor/e2e/tests/overlay.spec.js:103`, `subtitle-tutor/e2e/tests/helpers.js:38`, `subtitle-tutor/e2e/tests/fake-server.js:88`.
- [x] Шаг 9. Запуск Chromium пропущен согласно брифу. В первоначальном раунде Playwright не нашёл исполняемый файл Chromium `chromium-1255/chrome-win64/chrome.exe`. В этом раунде найдено 11 сценариев. `.superpowers/sdd/2026-12-08-translation-context/task-1-round1-report.bak:46`.
- [x] Шаг 10. Финальный `npm test` — 137/137. Синтаксис 14 JS-файлов проверен. Сообщение коммита приведено ниже.

## Fix round

- [x] F1. Промпт и нумерация заменены на сплошной список. Лишние переводы отфильтровываются по номеру, на повторе выбирается номер цели среди соседей. Тест фиксирует замер контроллера по границам строк 1–5 на E4B, включая «…она была полностью» и «государственной школой…». `subtitle-tutor/server/prompts.js:201`, `subtitle-tutor/server/router.js:185`, `subtitle-tutor/server/test/translate-lines.test.js:119`.
- [x] F2. Повторы ограничены тремя вызовами и общими 8 с через сигнал отмены. Если первый вызов занял почти 20 с, срок повторов заканчивается к 27,5 с от начала запроса, оставляя оверлею 0,5 с до его дедлайна. При ошибке повтора первый проход остаётся доступен, успешные исправления сохраняются. Закэшированные строки внутри окна передаются как известные. `subtitle-tutor/server/router.js:208`, `subtitle-tutor/server/router.js:215`, `subtitle-tutor/server/server.js:339`.
- [x] F3. Все шесть примеров проверены напрямую и через HTTP с подменённой моделью. `numbers` отдельно вызывает повтор. Ответ с единственной причиной `numbers` пригоден после повтора или исчерпания бюджета. `subtitle-tutor/server/translate-check.js:17`, `subtitle-tutor/server/router.js:231`, `subtitle-tutor/server/test/translate-check.test.js:25`, `subtitle-tutor/server/test/translate-lines.test.js:159`.
- [x] F4. Попытки учитываются по ключу языка и текста. `unsure` виден и допускает один повтор, пустой ответ — два. На паузе нет фонового запроса по таймеру. `♪`, `[Music]`, `[Музыка]` и `...` исключаются из отправки. `subtitle-tutor/extension/content.js:993`, `subtitle-tutor/extension/content.js:1005`, `subtitle-tutor/extension/content.js:1055`.
- [x] F5. Короткие английские комментарии к `translateLines` и `fetchTranslations` восстановлены. Комментарий панели объясняет пропуски в её пакетах без добавления контекста. Подменённый сервер умеет последовательно выдавать пустые и `unsure` ответы. `subtitle-tutor/server/router.js:182`, `subtitle-tutor/extension/content.js:1014`, `subtitle-tutor/extension/sidepanel.js:1448`, `subtitle-tutor/e2e/tests/fake-server.js:88`.
- [x] F6. Тесты EN→RU и RU→EN проверяют единый список, номера целей, игнорирование переведённого контекста и отсутствие повторов для известных строк внутри окна. `subtitle-tutor/server/test/translate-lines.test.js:102`, `subtitle-tutor/server/test/translate-lines.test.js:133`.
- [x] F7. Тесты обоих направлений проверяют вызовы по 5 с с подменёнными часами, максимум три повтора, отмену активного повтора, ошибки повтора, первый вызов с ошибкой и кэширование хороших строк. `subtitle-tutor/server/test/translate-lines.test.js:175`, `subtitle-tutor/server/test/translate-lines.test.js:197`, `subtitle-tutor/server/test/translate-lines.test.js:219`.
- [x] F8. Четыре e2e-сценария проверяют число попыток, отсутствие повтора при неизменной паузе и сброс в обоих направлениях. Регистрация сценариев проверена через Playwright `--list`. Выполнение требует Chromium. `subtitle-tutor/e2e/tests/overlay.spec.js:116`, `subtitle-tutor/e2e/tests/overlay.spec.js:143`.

## Проверки

| Каталог | Команда | Итог |
|---|---|---|
| `subtitle-tutor/server` | `node --test test/translate-check.test.js` до исходной реализации | Зафиксирован 1 сбой загрузки с `MODULE_NOT_FOUND` |
| `subtitle-tutor/server` | `node --test test/translate-check.test.js test/translate-lines.test.js \| Select-Object -Last 14; exit $LASTEXITCODE` | 37 прошло, 0 сбоев, 0 пропусков |
| `subtitle-tutor/server` | `npm test \| Select-Object -Last 22; exit $LASTEXITCODE` | 137 прошло, 0 сбоев, 0 пропусков |
| `subtitle-tutor/server` | `npm run test:integration` | 2 прошло, 2 сбоя декодирования WebM/Opus и AAC, 2 пропуска после 60 с ожидания Whisper |
| `subtitle-tutor/server` | `node --test "test/integration/*.test.js"` с временными `ST_DATA_DIR`, `ST_LEARNING_DB` и `ST_LOG_DIR` через `spawnSync(process.execPath, ['--test', 'test/integration/*.test.js'], ...)` | Также 2 прошло, 2 сбоя декодирования, 2 пропуска |
| `subtitle-tutor/e2e` | `node ./node_modules/@playwright/test/cli.js test tests/overlay.spec.js --list` | 11 обнаружено, включая 4 новых, 0 запущено |
| Корень репозитория | `git diff --check` | 0 ошибок |

Из `subtitle-tutor` выполнен `node --check $file` для `server/prompts.js`, `server/router.js`, `server/server.js`, `server/translate-check.js`, `server/test/translate-check.test.js`, `server/test/translate-lines.test.js`, `server/test/bg-asr.test.js`, `extension/content.js`, `extension/bg-asr.js`, `e2e/tests/fake-server.js`, `e2e/tests/helpers.js` и `e2e/tests/overlay.spec.js`. Для `extension/sidepanel.js` и `extension/i18n.js` выполнены `Copy-Item -LiteralPath $file -Destination $tempModule` и `node --check $tempModule` с удалением временных копий `.task-1-check-<GUID>.mjs`. Итог — 14 прошло, 0 сбоев. После последней правки повторно проверен `node --check subtitle-tutor/server/router.js` из корня.

Диагностика декодирования через `spawnSync('ffmpeg', ['-version'])` вернула `ENOENT`. Первый запуск интеграционного набора и первая диагностика через `local/media.js` унаследовали обычный профиль. Импорт `local/media.js` инициирует чтение `settings.json` и вызов `mkdirSync` для каталога `logs`. Эти команды не записывали настройки, данные или строки журнала. Повтор с изолированным профилем воспроизвёл те же два сбоя декодирования. Временный профиль удалён после выполнения.

## Файлы и сообщение коммита

15 проектных файлов в Task 1 и этот отчёт. В раунде исправлений обновлены 10 проектных файлов и отчёт.

- Сервер — `subtitle-tutor/server/translate-check.js`, `subtitle-tutor/server/prompts.js`, `subtitle-tutor/server/router.js`, `subtitle-tutor/server/server.js`.
- Расширение — `subtitle-tutor/extension/content.js`, `subtitle-tutor/extension/sidepanel.js`. Из первого раунда — `subtitle-tutor/extension/bg-asr.js`, `subtitle-tutor/extension/sidepanel.html`, `subtitle-tutor/extension/i18n.js`.
- Юнит-тесты — `subtitle-tutor/server/test/translate-check.test.js`, `subtitle-tutor/server/test/translate-lines.test.js`. Из первого раунда — `subtitle-tutor/server/test/bg-asr.test.js`.
- E2E — `subtitle-tutor/e2e/tests/overlay.spec.js`, `subtitle-tutor/e2e/tests/fake-server.js`. Из первого раунда — `subtitle-tutor/e2e/tests/helpers.js`.

`Перевод по Alt+T: соседние строки, ограниченные повторы и сброс кэша`

## Что проверить в реальном браузере

- Запустить `npm test -- tests/overlay.spec.js` из `subtitle-tutor/e2e` с Chromium. Проверить паузу, повторный показ строки после перемотки, пределы попыток и сброс без перезагрузки вкладки.
- Прогнать отрезок 4:39–4:45 на E4B и 12B в обоих направлениях. Сверить привязку ответа к исходной строке, особенно границу «…it was a fully» и следующей реплики. При медленной модели убедиться, что оверлей продолжает показывать уже полученные строки.
- Проверить кнопку сброса с работающим и выключенным локальным сервером. Сопоставить число очищенных записей с кэшем и проверить сообщение об ошибке в настройках.
