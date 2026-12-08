# Задача 4. Стенд сравнения перевода по Alt+T

## Требования

- [x] Синтетический EN-отрывок из 12 строк Whisper без пунктуации с разрывом «…was different it was a fully» / «public school…» — `docs/experiment/models/fixtures/translate-context.json:6`.
- [x] Тот же EN-отрывок с пунктуацией и перекрывающимися таймкодами JSON3 — `docs/experiment/models/fixtures/translate-context.json:6`, `docs/experiment/models/translate-context.js:199`.
- [x] Синтетический RU-отрывок из 10 строк с разрывами посреди предложений, с пунктуацией и без неё — `docs/experiment/models/fixtures/translate-context.json:37`.
- [x] Полные наборы идиом EN и RU из `compare-models.js` — `docs/experiment/models/fixtures/translate-context.json:20`, `docs/experiment/models/fixtures/translate-context.json:49`.
- [x] Команда `run <model-key> <out.json>` для заранее загруженной модели на `http://localhost:1234/v1`. Форма запроса через штатный клиент LM Studio соответствует `compare-models.js` — `docs/experiment/models/translate-context.js:11`, `docs/experiment/models/translate-context.js:175`, `docs/experiment/models/translate-context.js:343`, `docs/experiment/models/translate-context.test.js:33`.
- [x] Старый промпт получен через `git show df8de10:subtitle-tutor/server/prompts.js` во временный файл и загружен через `require` — `docs/experiment/models/translate-context.js:12`, `docs/experiment/models/translate-context.js:16`.
- [x] В `old-lines` целевая строка идёт первой, за ней до пяти следующих. Предыдущая строка считается уже закэшированной и исключена из запроса — `docs/experiment/models/translate-context.js:104`, `docs/experiment/models/translate-context.js:120`.
- [x] `new-lines` вызывает штатный `router.translateLines` с Before/After. Серверный маршрут формирует промпт, проверяет ответ и выполняет повторы — `docs/experiment/models/translate-context.js:130`, `docs/experiment/models/translate-context.js:183`.
- [x] Предложения собирает `buildSentences` из размеченных реплик, затем по одному переводит `router.translateSentence` с контекстом предыдущих предложений — `docs/experiment/models/translate-context.js:144`, `docs/experiment/models/translate-context.js:210`.
- [x] Сравниваются `Video:`, отсутствие `Video:` и `Video:` с `Next:`. Флаг меняется только в памяти для соответствующего прогона и восстанавливается после него — `docs/experiment/models/translate-context.js:144`, `docs/experiment/models/translate-context.js:213`.
- [x] Идиомы прогоняются в `old-lines`, `new-lines` и режиме предложений — `docs/experiment/models/translate-context.js:199`, `docs/experiment/models/translate-context.js:210`.
- [x] Все сценарии охватывают EN→RU и RU→EN — `docs/experiment/models/translate-context.js:196`, `docs/experiment/models/translate-context.test.js:78`.
- [x] Настройки модели меняются в объекте `settings.get()` без записей в конфигурацию. Перед стартом проверяется загруженный ключ, при запросе проверяются выбранная модель и ключ в теле запроса, при ответе — ключ модели, когда LM Studio возвращает его. Несовпадение останавливает прогон даже внутри перехваченного сервером повтора — `docs/experiment/models/translate-context.js:22`, `docs/experiment/models/translate-context.js:175`, `docs/experiment/models/translate-context.test.js:131`.
- [x] Загрузка и выгрузка моделей отключены для процесса эксперимента — `docs/experiment/models/translate-context.js:175`, `docs/experiment/models/translate-context.test.js:23`.
- [x] `ST_DATA_DIR`, `ST_LEARNING_DB` и `ST_LOG_DIR` заданы во временном каталоге до первого импорта серверных модулей. БД закрывается, каталог удаляется после прогона — `docs/experiment/models/translate-context.js:167`, `docs/experiment/models/translate-context.js:225`.
- [x] JSON хранит точные system/user сообщения, тело запроса, исходный ответ модели, время каждой попытки и операции, число повторов, разобранный результат и признаки сомнения — `docs/experiment/models/translate-context.js:22`, `docs/experiment/models/translate-context.js:222`.
- [x] `table <a.json> <b.json>` выводит Markdown со сравнением старого и нового перевода по каждому набору, модели и направлению; для предложений старые строки сопоставлены по пересечению таймкодов — `docs/experiment/models/translate-context.js:273`, `docs/experiment/models/translate-context.js:343`.
- [x] Блок скорости показывает предложения в минуту речи, среднее и максимум мс на предложение и секунды модели на минуту видео — `docs/experiment/models/translate-context.js:245`, `docs/experiment/models/translate-context.js:322`.
- [x] Вердикт предзагрузки на 60 с при 1× и 1,5× вычисляется по дедлайнам, принятым переводам и пропускной способности — `docs/experiment/models/translate-context.js:232`, `docs/experiment/models/translate-context.js:322`.
- [x] Добавлены и запущены тесты на сценарии обоих направлений, отказ при неверной модели, Markdown и расчёт предзагрузки — `docs/experiment/models/translate-context.test.js:70`.
- [x] Выполнен синтаксический контроль обоих новых JS-файлов — команды и результаты ниже.
- [x] Русскоязычный отчёт эксперимента содержит методику, команды для E4B и 12B и места «заполнит контроллер» — `docs/experiment/models/2026-12-08-translation-context.md:3`.
- [ ] Полные замеры качества и скорости E4B и 12B и заполнение результатов отведены контроллеру. Выполнен сокращённый пробный прогон E4B.

## Тесты

Из корня репозитория:

| Команда | Итог |
| --- | --- |
| `node --test docs/experiment/models/translate-context.test.js` | 3 прошли, 0 упали, 0 пропущены |
| `node --check docs/experiment/models/translate-context.js` | Код выхода 0 |
| `node --check docs/experiment/models/translate-context.test.js` | Код выхода 0 |

Из `subtitle-tutor/server` один раз запущен `npm test`. Из 201 теста прошли 197, упали 4, пропущено 0. Все четыре падения в `test/overlay-translation.test.js:26` и `test/overlay-translation.test.js:54`, по два на направление. Тест исполняет фрагмент `content.js` с `fetchTranslations`; новый вызов `isCurrentSubtitleVideo` находится внутри фрагмента, а объявление функции снаружи. Ошибка — `ReferenceError: isCurrentSubtitleVideo is not defined`.

Пробный запуск через `node -` вызвал `main(['run', 'gemma-4-e4b-it-qat', out])` на первых трёх репликах основного отрывка и первых двух репликах идиом в каждом направлении. Код выхода 0. По 6 строковых и 10 запросов предложений в каждом направлении. Прогрев вернул `gemma-4-e4b-it-qat`. Временный JSON удалён после проверки.

## Файлы и коммит

- `docs/experiment/models/translate-context.js`
- `docs/experiment/models/fixtures/translate-context.json`
- `docs/experiment/models/translate-context.test.js`
- `docs/experiment/models/2026-12-08-translation-context.md`
- `.superpowers/sdd/2026-12-08-translation-context/task-4-report.md` — служебный отчёт, игнорируется Git.

Предлагаемый коммит — `Перевод по Alt+T: стенд сравнения строк и предложений на E4B и 12B`.

## Проверки контроллера

- В старом оверлее `df8de10` срез захватывал четыре следующие строки. Размер пачки стенда следует брифу, который задаёт пять следующих. Новому строковому маршруту передаются те же цели, чтобы сравнить ответы на одинаковый текст.
- Вердикт по 60 с предполагает стартовый запас в 60 секунд видео. При включении Alt+T посреди просмотра первые переводы могут появиться позже. Стенд учитывает повторы внутри роутера, а задержки страницы, переключение источника и повтор запроса самим оверлеем требуют проверки в Chrome.
- Проверить на YouTube первое включение Alt+T, перемотку внутри предложения и между предложениями, ожидание транскрипта и переход к следующему видео без перезагрузки. Сравнить фактическое отставание на 1× и 1,5× с замерами стенда. `Next:` проверяется экспериментом напрямую через роутер.
- Исправление четырёх падений в извлечённом фрагменте `content.js` относится к параллельной задаче 3. После её правок повторить полный набор.
