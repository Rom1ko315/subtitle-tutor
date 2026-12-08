# Task 6 — публикация процесса разработки

## Round 3

### Чеклист брифа

- [x] CLI на Node.js со встроенными модулями. Интерфейсы `collect --plan <sdd-dir> --out <dir> [--subagents <dir> --since <iso> --until <iso>] [--session <jsonl>]... --denylist <file> [--repo <root>]` и `verify <dir> --denylist <file> [--repo <root>]` сохранены. `docs/experiment/tools/publish-run.js:3`, `docs/experiment/tools/publish-run.js:1127`.
- [x] Шаг 1. `collect` помещает текстовые `.md`, `.txt`, `.log`, `.diff`, `.bak` в `<out>[путь вне проекта]`, сохраняет номер раунда в имени, пропускает PDF и двоичные файлы. `docs/experiment/tools/publish-run.js:8`, `docs/experiment/tools/publish-run.js:55`, `docs/experiment/tools/publish-run.js:717`, `docs/experiment/tools/publish-run.test.js:61`.
- [x] Шаг 1. `stats.json` и русская `stats.md` содержат задачу, раунд, модель, усилие, версию CLI, токены, длительность по первой и последней метке или времени файлов, итоговый статус. `docs/experiment/tools/publish-run.js:410`, `docs/experiment/tools/publish-run.js:420`, `docs/experiment/tools/publish-run.js:604`, `docs/experiment/tools/publish-run.js:744`.
- [x] Шаг 2. `--subagents` читает пары `agent-*.jsonl` и `agent-*.meta.json` для заданного окна и пишет отчёты `<out>[путь вне проекта]<slug>.md` с описанием, моделью, известным усилием, токенами четырёх видов, количеством вызовов и длительностью. `docs/experiment/tools/publish-run.js:545`, `docs/experiment/tools/publish-run.js:639`, `docs/experiment/tools/publish-run.js:732`.
- [x] Шаг 2. В отчёт субагента попадает вход `SubagentHandback` или последний текст ассистента. Окружающие промпты, результаты инструментов и прочее содержимое транскрипта исключены. `docs/experiment/tools/publish-run.js:563`, `docs/experiment/tools/publish-run.test.js:95`, `docs/experiment/tools/publish-run.test.js:129`.
- [x] Шаг 2. Из каждой основной сессии берутся числовые сводки по моделям, количество ходов ассистента и первая и последняя даты окна. В `stats.md` есть таблицы и итоги. `docs/experiment/tools/publish-run.js:494`, `docs/experiment/tools/publish-run.js:530`, `docs/experiment/tools/publish-run.js:604`, `docs/experiment/tools/publish-run.test.js:95`.
- [x] Шаг 3. Все выходные материалы проверяются после нормализации CRLF → LF. Имена файлов проходят те же проверки, содержимое JSON сохраняет структуру. `docs/experiment/tools/publish-run.js:50`, `docs/experiment/tools/publish-run.js:334`, `docs/experiment/tools/publish-run.js:722`, `docs/experiment/tools/publish-run.js:742`, `docs/experiment/tools/publish-run.js:771`.
- [x] Шаг 3. Целый exec-блок с внешним путём получает «[скрыто при публикации: касалось файлов и путей вне проекта]», остальные внешние пути получают «[путь вне проекта]». Обработаны Windows, Git Bash, Unix и домашние пути. `docs/experiment/tools/publish-run.js:10`, `docs/experiment/tools/publish-run.js:94`, `docs/experiment/tools/publish-run.js:111`, `docs/experiment/tools/publish-run.js:308`.
- [x] Шаг 3. Адреса получают «[e-mail скрыт]» с исключениями GitHub и Claude. Ключи `sk-`, `ghp_`, `github_pat_`, `xox?-`, `AKIA`, `Bearer` и блоки ключей получают «[секрет скрыт]». `docs/experiment/tools/publish-run.js:10`, `docs/experiment/tools/publish-run.js:31`, `docs/experiment/tools/publish-run.js:202`, `docs/experiment/tools/publish-run.test.js:158`.
- [x] Шаг 3. Слова и многословные фразы из списка исключений совпадают без учёта регистра по границам слов. Строка или весь exec-блок заменяется на «[скрыто при публикации: не относится к проекту]». `docs/experiment/tools/publish-run.js:154`, `docs/experiment/tools/publish-run.js:171`, `docs/experiment/tools/publish-run.js:308`.
- [x] Шаг 4. `verify` использует общие правила и возвращает 0 для чистого выхода или 1 с сообщениями `file:line: reason`. Проверки не срабатывают на более длинные латинские и кириллические слова. `docs/experiment/tools/publish-run.js:372`, `docs/experiment/tools/publish-run.js:389`, `docs/experiment/tools/publish-run.js:1179`, `docs/experiment/tools/publish-run.test.js:143`, `docs/experiment/tools/publish-run.test.js:500`.
- [x] Шаг 5. Синтетические материалы покрывают CRLF и внешний каталог в команде, личную почту и noreply, макет ключа, латиницу, кириллицу и фразу, двух субагентов с одним вне окна и основную JSONL-сессию. Тесты сверяют результат, числа и отказ при проверке сырого входа. `docs/experiment/tools/publish-run.test.js:16`, `docs/experiment/tools/publish-run.test.js:61`, `docs/experiment/tools/publish-run.test.js:95`, `docs/experiment/tools/publish-run.test.js:143`.
- [x] Шаг 6. Раздел «Как публикуется процесс» перечисляет публикуемые материалы, исключённые исходные сессии, личные файлы, PDF аудита Gemini и материалы других проектов. Список исключений хранится вне Git. `docs/experiment/README.md:42`, `docs/experiment/README.md:56`.
- [x] Ограничение на данные. Прогоны использовали синтетические материалы и временные Git-репозитории внутри рабочей области. Из служебной папки прочитан указанный пользователем бриф. Реальные списки исключений, домашние транскрипты Claude, данные запусков из служебной папки и рабочие данные сервера не использовались. `docs/experiment/tools/publish-run.test.js:16`, `docs/experiment/tools/publish-run.test.js:294`.

### Чеклист замечаний Round 3

- [x] P1. Таймлайн публикует только текстовые блоки владельца и текст из закрытого `pasted_content` без обёртки и атрибутов. Остальные теги скрываются вместе с содержимым. Незакрытые блоки скрывают остаток. Служебные вставки `Contents of …` заменяются на «[скрыто: служебная вставка]» на уровне сообщения. `docs/experiment/tools/publish-run.js:791`, `docs/experiment/tools/publish-run.js:801`, `docs/experiment/tools/publish-run.js:882`, `docs/experiment/tools/publish-run.test.js:446`.
- [x] P2. Исходный и нормализованный поиск покрывает snake_case, camelCase, PascalCase, kebab-case, точки, пробелы, переносы, символы нулевой ширины и мягкие переносы. Длинные слова сохраняются. `docs/experiment/tools/publish-run.js:149`, `docs/experiment/tools/publish-run.js:171`, `docs/experiment/tools/publish-run.test.js:500`.
- [x] P3. Разрешены `*@users.noreply.github.com` и [e-mail скрыт]`. Тест проверяет близкие чужие адреса и домены. `docs/experiment/tools/publish-run.js:220`, `docs/experiment/tools/publish-run.test.js:521`.
- [x] P4. Все команды завершаются кодом 1 для пустого списка или списка только из комментариев. Понятное сообщение проверяется отдельно для пяти команд. `docs/experiment/tools/publish-run.js:159`, `docs/experiment/tools/publish-run.js:1158`, `docs/experiment/tools/publish-run.test.js:534`.
- [x] P5. В командах и выводе exec проверяются переходы за корень через `..`, внешние абсолютные пути и совпадения со списком. Отдельные строки `codex` и `user` не разрывают блок. Проверены прерванные команды и перемешанный вывод параллельных команд. `docs/experiment/tools/publish-run.js:240`, `docs/experiment/tools/publish-run.js:290`, `docs/experiment/tools/publish-run.js:308`, `docs/experiment/tools/publish-run.test.js:561`.
- [x] P6. Добавлены формы `[путь вне проекта]`, `[путь вне проекта]`, пути от корня без диска, UNC, пути в URL и некавыченные пути с пробелами. Обычные URL и пути внутри репозитория сохранены в тесте. `docs/experiment/tools/publish-run.js:42`, `docs/experiment/tools/publish-run.js:111`, `docs/experiment/tools/publish-run.test.js:598`.
[скрыто при публикации: не относится к проекту]
- [x] P8. UTF-16LE и UTF-16BE читаются по BOM или по чередованию NUL. Двоичные файлы и PDF в дереве и истории блокируются, если точный путь не разрешён. В список внесены все семь двоичных путей из инвентаризации Git, включая четыре значка расширения. `docs/experiment/tools/publish-run.js:55`, `docs/experiment/tools/publish-run.js:929`, `docs/experiment/tools/publish-run.js:967`, `docs/experiment/tools/publish-binary-allowlist.txt:2`, `docs/experiment/tools/publish-run.test.js:665`, `docs/experiment/tools/publish-run.test.js:686`.
- [x] P8. `--range` проверяет аннотированные теги через `git for-each-ref` и `git cat-file tag`, а также сообщения, имена и адреса автора и коммитера в диапазоне. `docs/experiment/tools/publish-run.js:993`, `docs/experiment/tools/publish-run.js:1005`, `docs/experiment/tools/publish-run.test.js:715`.
- [x] P9. `collect` сообщает о пропуске имён с `private-` и сегментов `private`, отклоняет план под `.superpowers/private` и после отказа `verify` удаляет созданные файлы и пустые папки. Существующий вывод защищён. `docs/experiment/tools/publish-run.js:675`, `docs/experiment/tools/publish-run.js:686`, `docs/experiment/tools/publish-run.js:771`, `docs/experiment/tools/publish-run.test.js:189`, `docs/experiment/tools/publish-run.test.js:742`.
- [x] P10. `scan` блокирует любой сегмент отслеживаемого пути, содержащий `denylist`, `deny-list` или `secret` без учёта регистра. `docs/experiment/tools/publish-run.js:926`, `docs/experiment/tools/publish-run.js:954`, `docs/experiment/tools/publish-run.test.js:766`.
- [x] P11. Вложенный `system-reminder` не раскрывает хвост внешнего блока, в том числе если внешний блок незакрыт или находится внутри вставки владельца. `docs/experiment/tools/publish-run.js:801`, `docs/experiment/tools/publish-run.test.js:478`.
- [x] README описывает отказ с пустым списком, очистку вывода, проверку истории и список разрешённых двоичных файлов. `docs/experiment/README.md:46`, `docs/experiment/README.md:56`, `docs/experiment/README.md:75`.

### Финальные проверки

- `node --test docs/experiment/tools/publish-run.test.js` — 25 прошло, 0 упало, 0 пропущено.
- `node --check docs/experiment/tools/publish-run.js` — код 0.
- `node --check docs/experiment/tools/publish-run.test.js` — код 0.
- `git diff --check -- docs/experiment/README.md` — код 0.
- `npm test` из `subtitle-tutor/server` — 246 прошло, 0 упало, 0 пропущено.

### Изменённые файлы

- `docs/experiment/tools/publish-run.js` — общие правила очистки, таймлайн, проверка Git и очистка вывода после отказа.
- `docs/experiment/tools/publish-run.test.js` — регрессии по всем замечаниям и обновлённые проверки предыдущих раундов.
- `docs/experiment/tools/publish-binary-allowlist.txt` — семь точных путей из инвентаризации Git.
- `docs/experiment/tools/fixtures/sdd/task-1-codex.log` — завершение синтетического лога приведено к формату счётчика токенов.
- `docs/experiment/tools/fixtures/sdd/task-1-report.md` — длина синтетического ключа соответствует проверяемому порогу.
- `docs/experiment/tools/fixtures/sdd/not-public.pdf` — удалён из рабочей копии. Синтетический PDF теперь создаётся в тестовой папке.
- `docs/experiment/README.md` — порядок публикации и причины отказа.
- `.superpowers/sdd/2026-12-08-translation-context/task-6-report.md` — отчёт.

Предлагаемый коммит

`Публикация процесса: скрывать служебные вставки и проверять историю Git перед отправкой`

### Что проверить контроллеру

Реальный прогон `collect`, `timeline` и `scan` остаётся у контроллера. Из-за неоднозначных границ текстового формата Codex очистка может скрыть общий блок параллельных команд или текст до следующего распознанного заголовка. Проверьте читаемость очищенного таймлайна и логов перед публикацией. Браузерная проверка не требуется, задача меняет CLI и документацию.
