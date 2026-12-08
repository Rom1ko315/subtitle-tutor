# Задача 1. Подготовка Antigravity CLI

Статус — **DONE_WITH_CONCERNS**.

## Чек-лист

- [x] Прочитаны официальные материалы о headless, разрешениях, настройках и песочнице, а также GitHub #76 и #318. Ключи, границы Windows и ссылки приведены в разделе «Документация».
- [x] Обёртка принимает `N MODEL EFFORT [context-file]`, использует `PLAN` и запускается из корня репозитория. `.superpowers/sdd/bin/agy-task.sh:5`.
- [x] Бриф извлекается по номеру задачи до следующего заголовка того же или более высокого уровня. Пути артефактов и файл базового коммита соответствуют шаблону. `.superpowers/sdd/bin/agy-task.sh:44`, `.superpowers/sdd/bin/agy-task.sh:60`, `.superpowers/sdd/bin/agy-task.sh:116`.
- [x] Промпт требует соблюдать границы репозитория, воздерживаться от git add/commit, других агентов и новых зависимостей, запускать тесты и перечислять требования брифа в отчёте. `.superpowers/sdd/bin/agy-task.sh:93`.
- [x] Промпт требует полный `task-N-report.md` и короткий `task-N-final.txt`. Пустой вывод допустим при наличии обоих файлов, а устаревшие файлы от предыдущего запуска не засчитываются. `.superpowers/sdd/bin/agy-task.sh:104`, `.superpowers/sdd/bin/agy-task.sh:123`, `.superpowers/sdd/bin/agy-task.sh:185`.
- [x] CLI получает `-p`, `--sandbox`, `--settings docs/experiment/tools/agy-settings.json`, `--mode accept-edits`, `--model`, `--effort`, `--log-file`, `--output-format json` и `--print-timeout` (60m по умолчанию). stdout и stderr пишутся вместе в `task-N-agy.stdout.txt`. `.superpowers/sdd/bin/agy-task.sh:13`, `.superpowers/sdd/bin/agy-task.sh:125`.
- [x] Внешний тайм-аут по умолчанию 3660 с, вызывает `taskkill.exe /PID <PID> /T /F` на Windows и отправляет SIGKILL группе на POSIX. Обёртка выводит `EXIT=timeout` и возвращает 124. `.superpowers/sdd/bin/agy-task.sh:14`, `.superpowers/sdd/bin/agy-task.sh:146`.
- [x] Настройки сессии используют документированные ключи и узкий список автоматически разрешённых команд. `docs/experiment/tools/agy-settings.json:2`. Границы этих правил описаны ниже.
- [x] Dry-run запускает обёртку через Bash с поддельным `agy` первым в PATH. Сценарий с пустым выводом и двумя отчётами проходит. `docs/experiment/tools/agy-task.test.js:33`, `docs/experiment/tools/agy-task.test.js:78`.
- [ ] Dry-run зависания подтверждает `EXIT=timeout` и код 124, но подтверждение завершения всего дерева заблокировано «Отказано в доступе» от `taskkill`. Тест проверяет оба PID и оставлен строгим. `docs/experiment/tools/agy-task.test.js:98`.
- [x] Dry-run без отчёта выдаёт `EXIT=missing-report`, указывает оба отсутствующих артефакта и сохраняет stderr. `docs/experiment/tools/agy-task.test.js:115`.
- [x] `collect` публикует `task-N-agy.log` и `task-N-agy.stdout.txt` с общими правилами очистки. У JSON-строк с командой или путём скрывается блок целиком при обнаружении выхода за границы репозитория. Этот же анализ выполняет `verify`. `docs/experiment/tools/publish-run.js:338`, `docs/experiment/tools/publish-run.js:390`, `docs/experiment/tools/publish-run.js:444`, `docs/experiment/tools/publish-run.js:790`.
- [x] Синтетический тест проверяет оба файла, вложенные поля, декодирование JSON, относительные и абсолютные пути, пустой stdout и общую очистку. `docs/experiment/tools/publish-run.test.js:95`.
- [x] README содержит раздел «Antigravity CLI как второй исполнитель», статус «подготовлено, проба после сброса лимита», известные проблемы и обход. `docs/experiment/README.md:45`.
- [x] Запущена точная команда для двух файлов тестов. Результат приведён ниже.

## Документация

- `-p <prompt>` запускает один headless-запрос, `--output-format json` запрашивает итог в JSON, `--print-timeout 60m` ограничивает ожидание ответа. В headless запрос разрешения, требующий ответа, может завершиться отказом инструмента при коде CLI 0. Принятый в брифе `--settings <file>` указан в Findings для установленной 1.5.11. В текущем публичном справочнике этого флага нет, поэтому его применение и приоритет над глобальной конфигурацией остаются пунктами живой проверки. `--log-file` документирует путь, но не схему записей. [Headless mode](https://antigravity.google/docs/cli/headless/), [CLI reference](https://antigravity.google/docs/cli/reference/).
- `allowNonWorkspaceAccess: false`, режим `accept-edits` и `toolPermission: "request-review"` оставляют операции за пределами workspace предметом разрешения. `enableTerminalSandbox: true` и `--sandbox` включают изоляцию терминала там, где она доступна. `permissions.allow`, `permissions.ask` и `permissions.deny` принимают правила `action(target)`. Приоритет — deny, затем ask, затем allow. `read_file(<absolute-path>)` даёт чтение, `write_file(<absolute-path>)` даёт чтение и запись. В сессии дополнительные файловые пути и workspace не выдаются. [CLI settings](https://antigravity.google/docs/cli-settings/), [CLI permissions](https://antigravity.google/docs/cli-permissions/), [Execution modes](https://antigravity.google/docs/cli/modes/).
- `permissions.allow` содержит только шаблоны `command(regex:…)` для `node` (скрипты, `--check`, `--test`, версия), `npm test`, `npm run test:integration`, `npx playwright test` с необязательным `--no-install` и читающих `git status/diff/log/show`. Точные шаблоны находятся в `docs/experiment/tools/agy-settings.json:6`. CLI с 1.5.8 сопоставляет всю строку в оболочках Windows. Остальные команды попадают под `request-review` при отсутствии другого разрешения. Правило `command` может покрывать и выполнение вне песочницы. Это список авторазрешений, а не изоляция произвольного JavaScript или процессов, которые запускают разрешённые скрипты. [CLI permissions](https://antigravity.google/docs/cli-permissions/), [Terminal sandbox](https://antigravity.google/docs/cli-sandbox/).
- **Windows.** Google документирует AppContainer на Windows 11 24H2 с обновлением от августа 2026 или новее. Папки за пределами профиля пользователя могут оставаться доступными на чтение. Временные каталоги и некоторые кэши также входят в стандартную область доступа. На неподдерживаемой системе `--sandbox` может не иметь эффекта. Документированной гарантии доступа строго в пределах рабочей копии эти ключи не дают. [Terminal sandbox](https://antigravity.google/docs/cli-sandbox/), [CLI reference](https://antigravity.google/docs/cli/reference/).
- #76 описывает пустой stdout при запуске без TTY. #318 описывает зависание с перенаправлением, в том числе с `--sandbox`. В #318 участник также сообщил о воспроизведении на Windows 11 с agy 1.4.10. Файлы отчёта и внешний тайм-аут обходят зависимость от вывода процесса. [GitHub #76](https://github.com/google-antigravity/antigravity-cli/issues/76), [GitHub #318](https://github.com/google-antigravity/antigravity-cli/issues/318).

## Проверки

| Точная команда | Итог |
|---|---|
| `node --test docs/experiment/tools/agy-task.test.js docs/experiment/tools/publish-run.test.js` | 28 прошли, 1 упал, 0 пропущены. Упал только тест завершения дерева. Запрос на повтор этой же команды вне песочницы отклонён с `Rejected("approval request failed")`. |
| `node --test docs/experiment/tools/agy-task.test.js` | Промежуточный прогон, 2 прошли, 1 упал на завершении дерева. |
| `node --test --test-name-pattern 'times out' docs/experiment/tools/agy-task.test.js` | Диагностический прогон, 0 прошли, 1 упал с отказом в доступе у `taskkill`. |
| `npm test` из `subtitle-tutor/server` | 263 прошли, 0 упали, 0 пропущены. |
| `node --check docs/experiment/tools/agy-task.test.js` | Код 0. |
| `node --check docs/experiment/tools/publish-run.js` | Код 0. |
| `node --check docs/experiment/tools/publish-run.test.js` | Код 0. |
| `bash -n .superpowers/sdd/bin/agy-task.sh` | Код 0. |
| ``$wrapperLines = Get-Content -Encoding utf8 -LiteralPath '.superpowers/sdd/bin/agy-task.sh'; $watchdogEnd = [Array]::IndexOf($wrapperLines, 'WATCHDOG'); $watchdogStart = [Array]::IndexOf($wrapperLines, "const fs = require('node:fs');"); $wrapperLines[$watchdogStart..($watchdogEnd - 1)] -join "`n" \| node --check`` | Встроенный JS проверен, код 0. Первое извлечение через sed не сработало из-за кавычек PowerShell. |
| `node -e "JSON.parse(require('node:fs').readFileSync('docs/experiment/tools/agy-settings.json', 'utf8'))"` | Код 0. |
| `git diff --check -- docs/experiment` | Код 0. Git предупредил о нормализации CRLF в README. |

## Файлы и коммит

- `.superpowers/sdd/bin/agy-task.sh` — локальная обёртка, игнорируется Git.
- `docs/experiment/tools/agy-settings.json` — настройки сессии.
- `docs/experiment/tools/agy-task.test.js` — dry-run через Bash.
- `docs/experiment/tools/publish-run.js` — очистка и публикация журналов.
- `docs/experiment/tools/publish-run.test.js` — синтетический журнал и проверка публикации.
- `docs/experiment/README.md` — раздел о втором исполнителе.
- `.superpowers/sdd/2026-12-08-agy-executor/task-1-report.md` — локальный отчёт, игнорируется Git.

Предлагаемый коммит — `Подготовка Antigravity CLI: обёртка задач и публикация логов`.

## Что осталось проверить

- После сброса лимита проверить на установленной версии `agy` передачу промпта через `-p`, обработку `--settings`, фактические границы рабочего каталога, доступные команды, запись двух отчётов и формат реального лога. Строгую границу чтения Windows нельзя считать подтверждённой. Отдельная браузерная проверка не нужна, поскольку интерфейс расширения не менялся.
- Повторить dry-run зависания на контроллере с доступным `taskkill /T /F`. В песочнице Codex завершение дерева и очистка оставшихся временных каталогов ранних прогонов были заблокированы. Остатки лежат в `docs/experiment/tools/.agy-task-test-*` и `docs/experiment/tools/.publish-run-test-A99wzZ`. Список PID поддельных процессов ранних прогонов лежит в их `pids.json`. Финальный dry-run использует отдельный игнорируемый временный каталог и подаёт поддельным процессам сигнал очистки после проверки.
- В плане на момент чтения есть только Task 1. Раздела Review Focus и Interfaces других задач в нём нет.
