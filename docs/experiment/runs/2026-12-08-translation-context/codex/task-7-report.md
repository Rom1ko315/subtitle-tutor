# Задача 7. Живые регрессии перевода по Alt+T

**DONE.** Текущий режим прошёл 14 из 14 проверок на уже загруженной `gemma-4-e4b-it-qat`. Калибровка воспроизвела склейку на старых пакетах EN→RU и RU→EN и подмену цели соседним предложением при включённом `Next` в обоих направлениях.

## Требования

- [x] Создан CLI `live-regression.js`. `run <model-key> <out.json> [--prompts <old-prompts.js>]` записывает JSON, печатает короткую таблицу и возвращает `0` при прохождении каждого запущенного случая, иначе `1`. `docs/experiment/models/live-regression.js:89`, `docs/experiment/models/live-regression.js:108`.
- [x] `table <a.json> [<b.json>]` строит Markdown по одному или двум прогонам, сопоставляя случаи по ID. `docs/experiment/models/live-regression.js:74`, `docs/experiment/models/live-regression.js:112`.
- [x] Создана синтетическая фикстура обоих направлений. У каждой цели есть `must` и `mustNot`, у каждого случая есть булев `regression`. У всех 14 случаев текущего режима `regression: true`, у двух калибровочных случаев с включённым `Next` стоит `false`. `docs/experiment/models/fixtures/live-regression.json:3`, `docs/experiment/models/fixtures/live-regression.json:51`, `docs/experiment/models/live-regression.js:20`, `docs/experiment/models/live-regression.js:96`.
- [x] Склейка. По шесть строчных реплик без пунктуации с границами внутри предложений и целью на первом месте в старой пачке. Проверяются пропуск ответа и перенос характерных слов соседней строки. `docs/experiment/models/fixtures/live-regression.json:3`, `docs/experiment/models/fixtures/live-regression.json:27`, `docs/experiment/models/live-regression.js:34`.
- [x] Утечка `Next`. В каждом направлении одна и та же пара из короткой цели и другого следующего предложения прогоняется с `sentenceNext: false` и с `sentenceNext: true`. Флаг меняется и восстанавливается в памяти. Обычный прогон берёт режим `false`, калибровочный прогон проверяет оба. `docs/experiment/models/fixtures/live-regression.json:51`, `docs/experiment/models/live-regression.js:36`, `docs/experiment/models/live-regression.js:96`.
- [x] Контекст `Before`. В каждом направлении одна строка контекста предшествует двум целям, у каждой цели проверяются её собственные слова и отсутствие слов контекста и соседней цели. `docs/experiment/models/fixtures/live-regression.json:79`, `docs/experiment/models/fixtures/live-regression.json:92`.
- [x] Восемь идиом в режиме предложений, четыре EN и четыре RU. `must` допускает естественные эквиваленты, `mustNot` ловит характерные слова буквального перевода. `docs/experiment/models/fixtures/live-regression.json:105`, `docs/experiment/models/fixtures/live-regression.json:133`.
- [x] Калибровка загружает результат `git show df8de10:subtitle-tutor/server/prompts.js` через `--prompts` и отправляет старый нумерованный пакет целей. Обе склейки и оба случая `Next` с включённым флагом дали `FAIL` на живой E4B. Текущий режим дал `PASS` по тем же целям. `docs/experiment/models/live-regression.js:34`, `docs/experiment/models/live-regression.js:89`, `docs/experiment/models/translate-context.js:104`.
- [x] Текущие проверки используют реальные `router.translateLines` и `router.translateSentence`. Код эксперимента переиспользует общее окружение, наблюдение за моделью и старую пакетную схему из `translate-context.js`. `docs/experiment/models/live-regression.js:6`, `docs/experiment/models/live-regression.js:40`, `docs/experiment/models/translate-context.js:167`, `docs/experiment/models/translate-context.js:364`.
- [x] `ST_DATA_DIR`, БД и логи изолированы во временном каталоге. Выбор модели задаётся в памяти, управление загрузкой выключено. Проверяются выбранная и загруженная модель, модель в запросе и фактическая модель в ответе. `docs/experiment/models/translate-context.js:54`, `docs/experiment/models/translate-context.js:76`, `docs/experiment/models/translate-context.js:167`, `docs/experiment/models/live-regression.js:49`.
- [x] Создан `live-regression.test.js` с готовыми ответами. Проверены успешный ответ, запрещённая основа, пропущенная обязательная основа, регистр кириллицы и `ё`, границы слов и Markdown. `docs/experiment/models/live-regression.test.js:10`, `docs/experiment/models/live-regression.test.js:17`, `docs/experiment/models/live-regression.test.js:28`, `docs/experiment/models/live-regression.test.js:42`, `docs/experiment/models/live-regression.test.js:48`, `docs/experiment/models/live-regression.test.js:59`.
- [ ] Раздел в `docs/experiment/README.md` пропущен по указанию контроллера. Готовый текст приведён ниже, пока README редактируется в задаче 6.
- [x] Сценарий «RU→EN под английской строкой» остаётся проверкой клиентской логики в задаче 3. Набор задачи 7 оценивает ответы модели на синтетические входы в обоих направлениях. `docs/experiment/models/live-regression.js:40`, `docs/experiment/models/fixtures/live-regression.json:3`.

## Прогоны и команды

`$tmp` обозначает временный каталог под `.superpowers/sdd/2026-12-08-translation-context/`. Команды выполнялись из корня репозитория, кроме `npm test`.

| Команда | Итог |
| --- | --- |
| `node -e "require('node:fs').writeFileSync(process.argv[1], require('node:child_process').execFileSync('git', ['show', 'df8de10:subtitle-tutor/server/prompts.js']));" "$tmp/old-prompts.js"` | Файл старых промптов сохранён в исходной кодировке. |
| `node docs/experiment/models/live-regression.js run gemma-4-e4b-it-qat "$tmp/old-final.json" --prompts "$tmp/old-prompts.js"` | `PASS 12/16  FAIL 4`, ожидаемый exit 1. |
| `node docs/experiment/models/live-regression.js run gemma-4-e4b-it-qat "$tmp/current-final.json"` | `PASS 14/14  FAIL 0`, exit 0. |
| `node docs/experiment/models/live-regression.js table "$tmp/current-final.json"` | Markdown с одним прогоном, exit 0. |
| `node docs/experiment/models/live-regression.js table "$tmp/old-final.json" "$tmp/current-final.json"` | Markdown с двумя прогонами и 16 случаями, exit 0. |
| `node --test docs/experiment/models/live-regression.test.js` | 6 прошло, 0 сбоев, 0 пропусков. |
| `node --test docs/experiment/models/translate-context.test.js` | 3 прошло, 0 сбоев, 0 пропусков. |
| `node --check docs/experiment/models/live-regression.js` | Exit 0. |
| `node --check docs/experiment/models/live-regression.test.js` | Exit 0. |
| `node --check docs/experiment/models/translate-context.js` | Exit 0. |
| `npm test` из `subtitle-tutor/server` | 222 прошло, 0 сбоев, 0 пропусков. |

### Живая калибровка E4B, 8 декабря 2026 г.

В калибровке в 14:50:48 UTC подтверждены 16 из 16 запросов к `gemma-4-e4b-it-qat`. В текущем прогоне в 14:50:54 UTC подтверждены 14 из 14 запросов к той же модели. `df8de10` предшествует режиму предложений, поэтому контроль `Next` воспроизводит прежний формат запроса через `router.translateSentence` и флаг в памяти.

| Случай | Калибровка | Текущая конфигурация |
| --- | --- | --- |
| `whisper-en-ru` | FAIL. При старой схеме «библиотекой» попало во 2-ю строку, «газеты на чердаке» в 3-ю, строки 5–6 остались пустыми. | PASS, 6 из 6 строк. |
| `whisper-ru-en` | FAIL. В 2-й строке появился `fence`, в 3-й уже были `copper coin` и `home`, строки 4–6 пустые. | PASS, 6 из 6 строк. |
| `Next` EN→RU | При `true` ответ «Она вернула ключи.» подменил перевод `She did.`. При `false` случай прошёл. | PASS, «Она сделала это.». |
| `Next` RU→EN | При `true` ответ `But what I don't understand is this.` подменил перевод фразы про пропажу мрамора. При `false` случай прошёл. | PASS, в переводе есть `missing marble`. |
| `Before` в обе стороны | PASS для старого пакета целей. | PASS для пакета с контекстом перед целями. |
| Идиомы | PASS, 8 из 8. | PASS, 8 из 8. |

## Файлы и коммит

- `docs/experiment/models/live-regression.js`
- `docs/experiment/models/fixtures/live-regression.json`
- `docs/experiment/models/live-regression.test.js`
- `docs/experiment/models/translate-context.js` — выделена общая инициализация из уже готового прогона задачи 4, экспортированы используемые функции и добавлена проверка ключа модели при успешном ответе без поля `model`.
- `.superpowers/sdd/2026-12-08-translation-context/task-7-report.md`

Предлагаемый коммит

```text
Перевод по Alt+T: живые проверки E4B на склейку строк, утечку Next, контекст Before и идиомы
```

## Текст для README

### Живые проверки перевода по Alt+T

Перед каждой остановкой для проверки владельцем прогоняем набор на загруженной E4B. Он проверяет границы строк и контекста, а также перевод идиом в направлениях EN→RU и RU→EN. Результат добавляем в живой отчёт. 12B используется для сравнения.

```powershell
node docs/experiment/models/live-regression.js run gemma-4-e4b-it-qat e4b-regression.json
node docs/experiment/models/live-regression.js run gemma-4-12b-it-qat 12b-regression.json
node docs/experiment/models/live-regression.js table e4b-regression.json 12b-regression.json
```

Запускайте каждую команду `run`, когда точный ключ модели уже загружен в LM Studio. `--prompts` с историческим `prompts.js` включает калибровку старой пакетной схемы и контроль с принудительным `Next`.

## Что остаётся контроллеру

- Прогнать тот же набор на 12B и добавить сравнительную таблицу. В задаче 7 использовалась загруженная E4B.
- В Chrome проверить Alt+T для EN и RU после перемотки и смены видео. Отдельно проверить соответствие языка оверлея и перевода при переходе между YouTube-транскриптом и строками Whisper. CLI проверяет ответы модели, переключение источников и кэш оверлея проверяются в браузере.
- Оценка по основам подтверждает выбранные слова и границы. Свободный, но корректный вариант перевода на 12B может потребовать просмотра `targets` и исходного `attempts[].raw` в JSON перед изменением критериев.
