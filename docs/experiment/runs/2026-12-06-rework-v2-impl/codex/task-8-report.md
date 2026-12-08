# Задача 8a. Серверный пул замеченных выражений

Статус **DONE**. Ветка `wave-c`, после задачи 7b.

## Требования

Пути в этом разделе указаны от `subtitle-tutor/`, если не указано иное.

- [x] Серверная логика находится в новом модуле `server/learning/pool.js:1`.
- [x] Таблица `pool` содержит все поля из брифа, уникальный `term_norm`, четыре допустимых значения `origin` и `seen DEFAULT 0` — `server/learning/pool.js:72`.
- [x] Таблица `pool_examples` содержит контекст и координаты сцены, первичный ключ `(term_norm, mark_id)` — `server/learning/pool.js:78`.
- [x] Модуль создаёт `pool`, `pool_examples` и `meta(key, value)` через `CREATE TABLE IF NOT EXISTS` — `server/learning/pool.js:69`.
- [x] Инициализация вызывается одной строкой после существующей инициализации меток, на том же соединении SQLite — `server/learning/db.js:75`.
- [x] Первый запуск читает `vocab.json` из `dataDir()` и переносит слова, контексты и доступные метаданные с `origin='vocab'` — `server/learning/pool.js:15`, `server/learning/pool.js:34`.
- [x] Импорт и запись `meta.vocab_migrated=1` выполняются в одной транзакции. Повторный запуск сохраняет те же строки — `server/learning/pool.js:34`, `server/test/pool.test.js:53`.
- [x] Миграция открывает `vocab.json` для чтения. Тест сравнивает байты до и после двух инициализаций — `server/learning/pool.js:17`, `server/test/pool.test.js:53`.
- [x] При отсутствии или повреждении файла импорт завершает обработку с 0 записей, предупреждением и маркером выполнения — `server/learning/pool.js:15`, `server/learning/pool.js:55`, `server/test/pool.test.js:77`.
- [x] Ошибка SQLite при миграции логируется, изменения откатываются, а запуск сервера продолжается. Маркер записывается только после успешного импорта или обработки отсутствующего либо повреждённого файла — `server/learning/pool.js:34`, `server/learning/pool.js:69`, `server/test/pool.test.js:105`.
- [x] Каждая новая сохранённая метка с непустым `term` вызывает `pool.add({term, context, source, origin, videoId, url, t, markId})`. Словарные метки получают `dict`, прочие метки получают `mark`. Повтор существующего `clientId` сохраняет прежнюю метку — `server/learning/marks.js:37`, `server/server.js:400`, `server/test/pool.test.js:131`.
- [x] `term_norm` приводит строку к нижнему регистру, убирает крайние пробелы, схлопывает внутренние пробельные символы, заменяет фигурные кавычки прямыми и убирает конечную пунктуацию. Тест покрывает английское выражение и русскую фразу — `server/learning/pool.js:10`, `server/test/pool.test.js:131`.
- [x] Добавление хранит выражение целиком в пределах действующего формата метки вместе с её контекстом. Повторная метка обновляет `last_mark_at`, сбрасывает `seen` в 0 и `retired_at` в NULL — `server/learning/pool.js:90`, `server/test/pool.test.js:131`.
- [x] Каждая новая пара `(term_norm, mark_id)` получает одну строку примера. Тест сохраняет две метки одного выражения из разных видео — `server/learning/pool.js:105`, `server/test/pool.test.js:131`.
- [x] При ошибке записи примера откатываются метка и запись пула. Повтор запроса может сохранить обе записи — `server/learning/marks.js:45`, `server/learning/pool.js:95`, `server/test/pool.test.js:196`.
- [x] `GET /pool?active=1` возвращает массив `[{id, term}]` для строк с `retired_at IS NULL` — `server/server.js:74`, `server/learning/pool.js:139`, `server/test/pool.test.js:214`.
- [x] `GET /pool` возвращает до 500 полных строк, включая выведенные из активного пула, по убыванию `last_mark_at` — `server/server.js:74`, `server/learning/pool.js:139`, `server/test/pool.test.js:214`.
- [x] Экспортирован `pool.add(...)` для задачи 9 с поддержкой `origin='review'` — `server/learning/pool.js:90`, `server/learning/pool.js:146`, `server/test/pool.test.js:184`.
- [x] Экспортирован `pool.previousExample(termNorm, excludeVideoId)`. Возвращает новейший пример из другого видео как `{context, title?, url, t}` или `null` — `server/learning/pool.js:120`, `server/test/pool.test.js:131`, `server/test/pool.test.js:184`.
- [x] Экспортирован `pool.counts()`, возвращающий `{active, total}` — `server/learning/pool.js:133`, `server/test/pool.test.js:214`.
- [x] `pool.retireAfter` добавлен в конфигурацию со значением 8 и читается при загрузке модуля для 8b — `server/config.json:17`, `server/learning/pool.js:8`.
- [x] Юнит-тесты используют временный каталог, временные БД, отдельный лог и временный HTTP-порт на loopback — `server/test/pool.test.js:22`.
- [x] Граница 8a соблюдена. Счётчик встреч и `pool_seen`, `POST [путь вне проекта]`, кэш и matcher расширения, флаги подчёркивания, список «Пул» и их проверки входят в 8b по `docs/plans/2026-12-06-rework-v2-impl.md:552`.
- [x] Существующие функции, loopback и CORS сохранены. Новый маршрут зарегистрирован после действующей проверки Host и Origin — `server/server.js:34`, `server/server.js:74`, `server/server.js:504`.
- [x] Изменения оставлены в рабочем дереве `wave-c`. Коммит и тег `c-8a` ставит контроллер. Зависимости и файлы пользователя не менялись.

## Проверки

Команды выполнялись из `subtitle-tutor/server`.

```powershell
node --check learning/pool.js; if ($LASTEXITCODE) { exit $LASTEXITCODE }; node --check learning/db.js; if ($LASTEXITCODE) { exit $LASTEXITCODE }; node --check learning/marks.js; if ($LASTEXITCODE) { exit $LASTEXITCODE }; node --check server.js; if ($LASTEXITCODE) { exit $LASTEXITCODE }; node --check test/pool.test.js
node --test test/pool.test.js
npm test
git diff --check
```

- `node --check` — все 5 файлов прошли, код 0.
- `node --test test/pool.test.js` — 7 прошли, 0 упали, 0 пропущены.
- `npm test` — 270 прошли, 0 упали, 0 отменены, 0 пропущены, 0 TODO.
- `git diff --check` — код 0. Git сообщил о преобразовании CRLF в LF в трёх уже существующих JS-файлах.

## Файлы

- `subtitle-tutor/server/learning/pool.js`
- `subtitle-tutor/server/learning/db.js`
- `subtitle-tutor/server/learning/marks.js`
- `subtitle-tutor/server/server.js`
- `subtitle-tutor/server/config.json`
- `subtitle-tutor/server/test/pool.test.js`
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-8-report.md`

Предлагаемый коммит

```
Волна C, задача 8a: серверный пул выражений, перенос словаря и примеры из меток
```

## Решения и проверка на реальных данных

- Если несколько записей словаря дают один `term_norm`, импорт берёт запись с самой поздней датой `lastAt` и сохраняет контекст из неё. Для старого словаря нет идентификатора метки, URL и таймкода. Такие записи доступны как элементы пула, а связанные сцены появляются из сохранённых меток.
- Тесты работали на временных данных. При следующем штатном запуске контроллер может проверить доступность `/health` и `/pool?active=1` после запуска и повторного запуска. Достаточно сверить число строк и предупреждения без вывода пользовательских слов и контекстов в отчёт.
- Браузерная проверка в 8a не проводилась. Подчёркивание и список проверяются в C1 после 8b.
- В указанном плане есть Global constraints и оба блока Overrides. Findings, Review Focus и явные Interfaces сверены по соседнему плану загрузчика, где есть эти заголовки. Для пула использованы интерфейсы Task 8 и Task 9 основного плана.
