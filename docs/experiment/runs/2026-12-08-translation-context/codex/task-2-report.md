# Task 2 — предложения из транскрипта и `POST [путь вне проекта]`

Статус: **DONE_WITH_CONCERNS**. Ветка `diag-memory`. Изменения этого раунда затронули 11 файлов и этот отчёт.

## Чек-лист брифа

- [x] Библиотека загружается как классический скрипт перед `content.js` и экспортирует `ST_Sentences` через `globalThis` и `module.exports`. `subtitle-tutor/extension/manifest.json:24`, `subtitle-tutor/extension/lib/sentences.js:235`.
- [x] `buildSentences(lines, { lang })` принимает строки с обязательным `start` и необязательным `end`, возвращает упорядоченные неперекрывающиеся интервалы `{ start, end, text }` в секундах. `subtitle-tutor/extension/lib/sentences.js:23`, `subtitle-tutor/extension/lib/sentences.js:151`, `subtitle-tutor/server/test/sentences-lib.test.js:39`.
- [x] `sentenceAt(sentences, t)` возвращает индекс или `-1` с допусками на краях и с учётом длины паузы. `subtitle-tutor/extension/lib/sentences.js:211`, `subtitle-tutor/server/test/sentences-lib.test.js:191`.
- [x] `nextToTranslate(sentences, t, isDone, horizonSec = 60)` проверяет текущее предложение, затем идёт вперёд по порядку, пропускает готовые, соблюдает горизонт и возвращает `-1`, когда подходящих нет. Перемотка использует новую позицию. `subtitle-tutor/extension/lib/sentences.js:224`, `subtitle-tutor/server/test/sentences-lib.test.js:216`.
- [x] Шаг 1. EN и RU используют синтетические реплики, написанные для тестов. `subtitle-tutor/server/test/sentences-lib.test.js:7`.
- [x] Шаг 1. Для перекрывающихся JSON3-реплик эффективный конец равен `min(end, next.start)`, граница предложения внутри реплики интерполируется по позиции символов. Тесты EN и RU. `subtitle-tutor/extension/lib/sentences.js:52`, `subtitle-tutor/extension/lib/sentences.js:75`, `subtitle-tutor/server/test/sentences-lib.test.js:39`.
- [x] Шаг 1. `>>` принудительно ставит границу и удаляется из текста. Тесты EN и RU. `subtitle-tutor/extension/lib/sentences.js:88`, `subtitle-tutor/server/test/sentences-lib.test.js:56`.
- [x] Шаг 1. Сокращения, инициалы и десятичные числа сохраняются. `…`, `?!`, закрывающие кавычки и скобки обработаны. Тесты EN и RU включают сокращения через две реплики. `subtitle-tutor/extension/lib/sentences.js:12`, `subtitle-tutor/extension/lib/sentences.js:57`, `subtitle-tutor/server/test/sentences-lib.test.js:62`.
- [x] Шаг 1. Для речи без пунктуации граница ставится на паузе от 0,8 с или на следующем стыке реплик после достижения 20 слов при низкой локальной плотности пунктуации. Ограничение длительности 12 с, при разрезе по длительности сохраняются минимум четыре слова, когда они помещаются. Конец текста и обязательная пауза G2 допускают более короткий фрагмент. Тесты EN и RU. `subtitle-tutor/extension/lib/sentences.js:166`, `subtitle-tutor/server/test/sentences-lib.test.js:87`, `subtitle-tutor/server/test/sentences-lib.test.js:124`.
- [x] Шаг 1. Тест 60 слов проверяет разрезы на стыках реплик, длительность до 12 с и лимиты 30 слов EN / 25 слов RU. Отдельная пара тестов достигает каждого лимита в локально пунктуированном окне. `subtitle-tutor/server/test/sentences-lib.test.js:132`, `subtitle-tutor/server/test/sentences-lib.test.js:147`.
- [x] Шаг 1. Песенные значки и теги вроде `[Music]` пропускаются, `[ __ ]` сохраняется отдельно и внутри реплики. Тесты EN и RU. `subtitle-tutor/extension/lib/sentences.js:9`, `subtitle-tutor/server/test/sentences-lib.test.js:180`.
- [x] Шаг 1. Тесты `sentenceAt` на внутренние точки и края, ранний допуск −0,1 с, поздний допуск +0,5 с на длинной паузе, короткие и длинные паузы, перемотку вперёд и назад. Тесты EN и RU. `subtitle-tutor/server/test/sentences-lib.test.js:191`, `subtitle-tutor/server/test/sentences-lib.test.js:199`.
- [x] Шаг 1. Тесты `nextToTranslate` на текущую реплику, последовательный поиск, пропуск готовых, горизонт, `-1` и перемотку. Тесты EN и RU. `subtitle-tutor/server/test/sentences-lib.test.js:216`.
- [x] Шаг 2. Для раунда исправлений сначала запущены регрессии поверх полученной реализации, затем исправлена библиотека и подтверждён проход. Итоги красного и зелёного запусков указаны ниже. `subtitle-tutor/server/test/sentences-lib.test.js:108`.
- [x] Шаг 3. Системный промпт переводит ровно одно предложение с EN на RU или с RU на EN, ограничивает контекст местоимениями, именами и терминами, требует сохранить фрагментарность, применяет `idiomRule` и выводит только перевод. `subtitle-tutor/server/prompts.js:209`, `subtitle-tutor/server/test/translate-sentence.test.js:100`.
- [x] Шаг 3. Пользовательский промпт содержит известные метаданные в `Video:`, затем `Earlier:` со строками `- text => translation`, затем опциональный `Next:` со строкой `- text`, последним идёт `Translate:`. G1 управляет `Next:`. `subtitle-tutor/server/router.js:258`, `subtitle-tutor/server/router.js:275`.
- [x] Шаг 3. Локальный запрос выполняется с температурой 0 и `maxTokens = min(600, 60 + 2 * source.length)`. `subtitle-tutor/server/router.js:268`, `subtitle-tutor/server/test/translate-sentence.test.js:109`, `subtitle-tutor/server/test/translate-sentence.test.js:128`.
- [x] Шаг 3. `router.translateSentence({ text, from, to, title, channel, before, after, signal })` отдаёт `{ result, provider, fallback, unsure }`, вызывает `checkOne` из Task 1 и делает максимум один повтор без `Video:` и `Next:`. Повторно сомнительный результат возвращается с `unsure: true`. `subtitle-tutor/server/router.js:255`, `subtitle-tutor/server/router.js:281`, `subtitle-tutor/server/router.js:562`, `subtitle-tutor/server/test/translate-sentence.test.js:131`.
- [x] Шаг 4. `POST [путь вне проекта]` принимает `text`, `from`, `to`, `videoId` и опциональные `title`, `channel`, до двух элементов `before` и одного `after`. Ответ содержит `translation`, `provider`, `fallback`, `cached`, `unsure`. `subtitle-tutor/server/server.js:357`, `subtitle-tutor/server/server.js:366`, `subtitle-tutor/server/server.js:370`, `subtitle-tutor/server/server.js:383`.
- [x] Шаг 4. Отсутствующий или пустой `videoId` даёт HTTP 400, `text` ограничен 600 символами. Тесты EN→RU и RU→EN. `subtitle-tutor/server/server.js:359`, `subtitle-tutor/server/test/translate-sentence.test.js:113`.
- [x] Шаг 4. Ключ кэша `videoId|from>to|text`, максимум 3000 записей. Сомнительный результат не попадает в кэш. `subtitle-tutor/server/server.js:364`, `subtitle-tutor/server/server.js:379`, `subtitle-tutor/server/test/translate-sentence.test.js:131`.
- [x] Шаг 4. `POST [путь вне проекта]` очищает оба кэша и возвращает их прежние размеры. Завершившийся после сброса запрос не наполняет кэш снова. `subtitle-tutor/server/server.js:379`, `subtitle-tutor/server/server.js:386`, `subtitle-tutor/server/test/translate-sentence.test.js:227`.
- [x] Шаг 5. Тесты со стабом модели проверяют порядок секций, метаданные с заголовком и без него, попадание в кэш для тех же видео и текста, промах для другого видео. Обе стороны перевода. `subtitle-tutor/server/test/translate-sentence.test.js:92`, `subtitle-tutor/server/test/translate-sentence.test.js:113`.
- [x] Шаг 5. Тесты со стабом модели проверяют слишком длинный ответ, один повтор без `Next:` и `Video:`, флаг `unsure` и отсутствие записи в кэше. Обе стороны перевода. `subtitle-tutor/server/test/translate-sentence.test.js:131`.
- [x] Шаг 6. Полный `npm test` и синтаксическая проверка изменённых JS прошли. Сообщение коммита предложено ниже. `subtitle-tutor/server/package.json:11`.

## Fix round

- [x] **G1.** В `config.json` добавлен ключ `translation.sentenceNext: false`. API принимает `after`, а `Next:` включается только при `true`. Тесты EN→RU и RU→EN проверяют умолчание, включённый режим и удаление `Next:` при повторе. `subtitle-tutor/server/config.json:74`, `subtitle-tutor/server/router.js:275`, `subtitle-tutor/server/server.js:374`, `subtitle-tutor/server/test/translate-sentence.test.js:92`, `subtitle-tutor/server/test/translate-sentence.test.js:113`, `subtitle-tutor/server/test/translate-sentence.test.js:131`.
- [x] **G2.** Пауза от 0,8 с всегда ставит границу. После 20 слов проверяется входящая реплика и три предыдущие. Локальная пунктуация разрешает верхний предел 30 слов EN / 25 слов RU при 12 с. Добавлены EN и RU регрессии с секциями 0–4 с и 6–12 с и финальной репликой с точкой на 12 с, с короткой фразой перед обязательной паузой, с далёкой пунктуацией и с точкой в третьей предыдущей реплике. `subtitle-tutor/extension/lib/sentences.js:166`, `subtitle-tutor/server/test/sentences-lib.test.js:100`, `subtitle-tutor/server/test/sentences-lib.test.js:108`, `subtitle-tutor/server/test/sentences-lib.test.js:132`, `subtitle-tutor/server/test/sentences-lib.test.js:147`.
- [x] **G3.** `sentenceAt` держит предыдущую реплику до раннего порога следующей на паузах до 1,5 с, на длинных паузах держит до +0,5 с, далее возвращает `-1` до следующего предложения. Добавлены EN и RU тесты на паузы 0,6, 1,4, 1,5, 1,6 и 3 с. `subtitle-tutor/extension/lib/sentences.js:211`, `subtitle-tutor/server/test/sentences-lib.test.js:199`.
- [x] **G4.** Реплики с одинаковым стартом делят один положительный видимый интервал. Текст сохраняется в исходном порядке. Добавлены EN и RU тесты на сохранение текста, положительную длительность и отсутствие пересечения. `subtitle-tutor/extension/lib/sentences.js:28`, `subtitle-tutor/server/test/sentences-lib.test.js:164`.
- [x] **G5.** `1990г.`, `XX в.`, `ch. 5` и `No. 3` внутри фразы сохраняются. `U.S.`, `a.m.`, `p.m.` и `etc.` ставят границу перед заглавной буквой и сохраняются перед строчной или цифрой. Добавлены языковые тесты сокращений по применимости и все три случая продолжения для EN и RU. `subtitle-tutor/extension/lib/sentences.js:13`, `subtitle-tutor/extension/lib/sentences.js:64`, `subtitle-tutor/server/test/sentences-lib.test.js:69`.
- [x] **G6.** Текст, метаданные, соседние реплики и предыдущие переводы нормализуются перед подстановкой. Добавлены тесты EN→RU и RU→EN с CRLF, табуляцией, пробелами и вложенной строкой `Next:`. `subtitle-tutor/server/router.js:258`, `subtitle-tutor/server/router.js:279`, `subtitle-tutor/server/test/translate-sentence.test.js:145`.
- [x] **G7.** `translateSentence` передаёт `claude.oneShot(sys, user)` как ветку общего роутера. Правило local-only для `translate` сохраняет фактический вызов в LM Studio даже при `routing.translate = 'claude'`. Добавлены тесты EN→RU и RU→EN с проверкой нуля вызовов Claude. `subtitle-tutor/server/router.js:51`, `subtitle-tutor/server/router.js:271`, `subtitle-tutor/server/test/translate-sentence.test.js:160`.
- [x] **G8.** В построчном режиме контекст берётся в пределах 10 с от начала первой или последней речевой реплики запроса соответственно. Добавлены EN→RU и RU→EN тесты на соседей ровно в 10 с, сразу за границей и после служебных реплик. `subtitle-tutor/extension/content.js:1027`, `subtitle-tutor/server/test/overlay-translation.test.js:54`.
- [x] **G9.** Установлено `engines.node: ">=20.3"` в манифесте и lock-файле. В двух README с упоминанием Node 18 указан проверенный Node.js 24 и требование `node:sqlite`. `subtitle-tutor/server/package.json:16`, `subtitle-tutor/server/package-lock.json:14`, `README-detailed.md:129`, `README-detailed.md:136`, `subtitle-tutor/README.md:19`.

## Тесты

- Из `subtitle-tutor/server` команда `node --test test/sentences-lib.test.js test/translate-sentence.test.js test/overlay-translation.test.js`. Первый запуск на исходной реализации — 38 passed, 22 failed. Промежуточный запуск — 55 passed, 5 failed. Зелёный запуск — 60 passed, 0 failed.
- Из `subtitle-tutor/server` команда `npm test`, которая запустила `node --test "test/*.test.js"`. Итог на Node.js 24.20.0 — 201 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo. Финальный прогон включает уточнённую регрессию окна пунктуации.
- Из корня репозитория выполнены следующие команды синтаксической проверки. Все 11 файлов прошли. Временная копия удалена.

```powershell
node --check subtitle-tutor/extension/content.js
node --check subtitle-tutor/extension/lib/sentences.js
node --check subtitle-tutor/server/lmstudio.js
node --check subtitle-tutor/server/prompts.js
node --check subtitle-tutor/server/router.js
node --check subtitle-tutor/server/server.js
node --check subtitle-tutor/server/test/overlay-translation.test.js
node --check subtitle-tutor/server/test/sentences-lib.test.js
node --check subtitle-tutor/server/test/translate-lines.test.js
node --check subtitle-tutor/server/test/translate-sentence.test.js
$checkFile = Join-Path $PWD 'subtutor-sidepanel-f83a3bc4-afb9-4aa0-bee0-a83fcff56828.mjs'
Copy-Item -LiteralPath 'subtitle-tutor/extension/sidepanel.js' -Destination $checkFile
node --check $checkFile
Remove-Item -LiteralPath $checkFile
git diff --check
```

`git diff --check` завершился с кодом 0.

## Файлы раунда

- `subtitle-tutor/extension/content.js`
- `subtitle-tutor/extension/lib/sentences.js`
- `subtitle-tutor/server/config.json`
- `subtitle-tutor/server/router.js`
- `subtitle-tutor/server/package.json`
- `subtitle-tutor/server/package-lock.json`
- `subtitle-tutor/server/test/overlay-translation.test.js`
- `subtitle-tutor/server/test/sentences-lib.test.js`
- `subtitle-tutor/server/test/translate-sentence.test.js`
- `README-detailed.md`
- `subtitle-tutor/README.md`
- `.superpowers/sdd/2026-12-08-translation-context/task-2-report.md`

Рабочее дерево содержит полученные до этого раунда правки в `extension/manifest.json`, `extension/sidepanel.js`, `server/lmstudio.js`, `server/prompts.js`, `server/server.js` и `server/test/translate-lines.test.js`. Индекс Git и история не изменялись.

Предлагаемое сообщение коммита

```text
Перевод по Alt+T: предложения из транскрипта, контекст без следующей фразы и границы по паузам
```

## Что проверить в браузере

- В реальном Chrome проверить построчный Alt+T на EN и RU с длинной паузой возле пачки. Тесты подтверждают состав сообщения к background через VM. HTTP-тесты используют стаб модели, а замер качества E4B на реальных субтитрах выполнил контроллер до раунда исправлений.
- После подключения режима предложений в Task 3 повторить сценарий контроллера на E4B с русской фразой про гипотезу и проверить показ после перемотки через короткую и длинную паузы.
- Значение `engines` соответствует G9. Для запуска также требуется встроенный `node:sqlite`, который импортируется при старте. Полный набор тестов прошёл на Node.js 24.20.0. `subtitle-tutor/server/learning/db.js:6`.
