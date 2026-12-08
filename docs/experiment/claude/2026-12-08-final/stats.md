# Статистика разработки

## Codex

| Задача | Раунд | Модель | Усилие | Версия CLI | Токены | Время, мс | Источник времени | Итоговый статус |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| final | 1 | gpt-6.2-sol | high | v0.171.0 | 145102 | 191807 | лог | Исправлены все 11 замечаний в рабочем дереве `rework-v2`. [Отчёт с привязками к коду и сообщением для коммита](.superpowers/sdd/2026-12-06-rework-v2-impl/final-fix-report.md) |
| final | 2 | gpt-6.2-sol | medium | v0.171.0 | 286269 | 140013 | время файлов | Исправлены все три пункта. Ответы HTTP 4xx больше не блокируют очереди, очередь меток хранит до 500 записей, а поздняя инъекция пропускает некорректные URL фреймов. [Раздел Fix round 2 добавлен в отчёт](.superpowers/sdd/2026-12-06-rework-v2-impl/final-fix-report.md). |
| task-2 | 0 | gpt-6.2-sol | medium | v0.171.0 | 119192 | 431095 | лог | **DONE** · 21 файл проекта и [отчёт](.superpowers/sdd/2026-12-06-rework-v2-impl/task-2-report.md). |
| task-3 | 1 | gpt-6.2-sol | medium | v0.171.0 | 156651 | 118020 | время файлов | **DONE** — исправлены все три замечания. Изменены 3 файла проекта, в [отчёт](.superpowers/sdd/2026-12-06-rework-v2-impl/task-3-report.md:72) добавлен раздел `Fix round 1`. |
| task-4 | 0 | gpt-6.2-sol | medium | v0.171.0 | 96947 | 1370296 | время файлов | **DONE_WITH_CONCERNS** · 12 файлов проекта и [отчёт Task 4](.superpowers/sdd/2026-12-06-rework-v2-impl/task-4-report.md). |
| task-4 | 1 | gpt-6.2-sol | medium | v0.171.0 | 152490 | 360762 | время файлов | **DONE** · 9 файлов проекта и [раздел Fix round 1](.superpowers/sdd/2026-12-06-rework-v2-impl/task-4-report.md:54). |
| task-4 | 2 | gpt-6.2-sol | medium | v0.171.0 | 197303 | 322322 | время файлов | **DONE_WITH_CONCERNS** · 8 файлов проекта и [отчёт Fix round 2](.superpowers/sdd/2026-12-06-rework-v2-impl/task-4-report.md:72). |
| task-5 | 0 | gpt-6.2-sol | medium | v0.171.0 | 93425 | 988994 | время файлов | **Статус — DONE_WITH_CONCERNS.** Журнал просмотра работает при закрытой панели. Изменено 16 файлов проекта и добавлен [отчёт Task 5](.superpowers/sdd/2026-12-06-rework-v2-impl/task-5-report.md). |
| task-5 | 1 | gpt-6.2-sol | medium | v0.171.0 | 127335 | 309753 | время файлов | **Статус — DONE_WITH_CONCERNS.** Все пять замечаний исправлены. Изменено 8 файлов проекта и дополнен [отчёт, раздел Fix round 1](.superpowers/sdd/2026-12-06-rework-v2-impl/task-5-report.md:62). |
| task-6 | 0 | gpt-6.2-sol | high | v0.171.0 | 176001 | 2097876 | время файлов | **DONE_WITH_CONCERNS.** Изменён 21 файл проекта и подготовлен [отчёт Task 6](.superpowers/sdd/2026-12-06-rework-v2-impl/task-6-report.md). |
| task-6 | 1 | gpt-6.2-sol | high | v0.171.0 | 223963 | 369163 | время файлов | **DONE_WITH_CONCERNS.** Исправлены все 8 замечаний. Изменено 12 файлов проекта и добавлен раздел [Fix round 1](.superpowers/sdd/2026-12-06-rework-v2-impl/task-6-report.md). |
| task-7 | 0 | gpt-6.2-sol | medium | v0.171.0 | 116569 | 911499 | время файлов | **DONE_WITH_CONCERNS** — изменено 20 файлов проекта и добавлен [отчёт Task 7](.superpowers/sdd/2026-12-06-rework-v2-impl/task-7-report.md). |
| task-7 | 1 | gpt-6.2-sol | medium | v0.171.0 | 141206 | 179870 | время файлов | **DONE_WITH_CONCERNS** — исправлены все четыре замечания. Изменено 8 файлов и дополнен [отчёт Fix round 1](.superpowers/sdd/2026-12-06-rework-v2-impl/task-7-report.md:62). |
| task-7b-codex | 0 | gpt-6.2-sol | high | v0.174.0 | 152003 | 0 | время файлов | — |
| task-7b-round1-codex | 1 | gpt-6.2-sol | high | v0.174.0 | 148745 | 129306 | лог | — |
| task-8 | 0 | gpt-6.2-sol | high | v0.174.0 | 72007 | 348970 | время файлов | **DONE** — серверная часть 8a реализована в `wave-c`. Изменено 6 файлов проекта и добавлен [отчёт](.superpowers/sdd/2026-12-06-rework-v2-impl/task-8-report.md). |
| task-E1 | 0 | gpt-6.2-sol | medium | v0.171.0 | 64454 | 352109 | время файлов | **DONE_WITH_CONCERNS** — 10 файлов проекта и [отчёт E1]([путь вне проекта]). |
| wip-task-7b-codex | 0 | gpt-6.2-sol | medium | v0.171.0 | 79122 | 0 | время файлов | **DONE_WITH_CONCERNS** — 15 project files changed, plus the [Task 7b report](.superpowers/sdd/2026-12-06-rework-v2-impl/task-7b-report.md). |
| **Итого** | — | — | — | — | 2548784 | 8621855 | — | — |

## Субагенты Claude

| Описание | Модель | Усилие | Вход | Чтение кеша | Запись кеша | Выход | Вызовы инструментов | Время, мс |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fable: diagnose YouTube CC auto-enable | claude-fable-5-2 | high | 14 | 323407 | 78604 | 14145 | 15 | 169547 |
| Audit numbers across experiment reports | claude-sonnet-5-5 | medium | 30 | 917274 | 90739 | 13092 | 20 | 109866 |
| Implement YouTube CC auto-enable fix | claude-opus-5-5 | high | 88 | 6693865 | 417615 | 118870 | 50 | 2165969 |
| Fable review of the CC fix | claude-fable-5-2 | high | 18 | 603588 | 108659 | 40993 | 16 | 428255 |
| Re-check CC fix round 2 (Opus) | claude-opus-5-5 | high | 16 | 361909 | 43728 | 11269 | 9 | 111632 |
| Fable: plan for Tasks D and 12 | claude-fable-5-2 | high | 34 | 1182580 | 122279 | 26591 | 28 | 277285 |
| Implement Task D + remark 2 (Opus) | claude-opus-5-5 | high | 274 | 29583190 | 598827 | 154093 | 136 | 3143620 |
| Implement Task 12 server half (Sonnet) | claude-sonnet-5-5 | medium | 80 | 4187258 | 145237 | 36775 | 43 | 459740 |
| Review Task 12 server half (Opus) | claude-opus-5-5 | high | 36 | 1129488 | 63454 | 12377 | 20 | 123044 |
| Code review of Task D (Opus) | claude-opus-5-5 | high | 60 | 2217273 | 171874 | 23412 | 31 | 1310286 |
| Fable scenario review of Task D | claude-fable-5-2 | high | 28 | 895905 | 119522 | 27325 | 21 | 281456 |
| Implement Task 12 client half (Opus) | claude-opus-5-5 | high | 214 | 17677965 | 262002 | 87281 | 109 | 1974508 |
| Code review of Task 12 client (Opus) | claude-opus-5-5 | high | 64 | 2470315 | 190207 | 19619 | 34 | 865793 |
| Fable scenario review of Task 12 client | claude-fable-5-2 | high | 24 | 728503 | 96650 | 18194 | 17 | 189069 |
| Fable: what was missed before final stop | claude-fable-5-2 | high | 40 | 1780075 | 134764 | 16089 | 25 | 166560 |
| Fix repeat session count + player-text flag | claude-sonnet-5-5 | medium | 32 | 815518 | 62768 | 7401 | 17 | 532347 |
| Update stale owner-facing docs | claude-sonnet-5-5 | medium | 16 | 438709 | 75686 | 7525 | 12 | 51706 |
| Review final fixes (repeat session, flag) | claude-sonnet-5-5 | medium | 12 | 239999 | 30528 | 2331 | 6 | 24952 |
| **Итого** | — | — | 1080 | 72246821 | 2813143 | 637382 | 609 | 12385635 |

## Основные сессии Claude

| Сессия | Модель | Вход | Чтение кеша | Запись кеша | Выход | Ходы ассистента | Первое событие | Последнее событие |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | claude-opus-5-5 | 384 | 91463022 | 287308 | 108124 | 154 | — | — |
| 1 | **Итого по сессии** | 384 | 91463022 | 287308 | 108124 | 154 | 2026-12-08T18:40:28.345Z | 2026-12-08T21:50:29.473Z |
| — | **Итого** | 384 | 91463022 | 287308 | 108124 | 154 | — | — |
