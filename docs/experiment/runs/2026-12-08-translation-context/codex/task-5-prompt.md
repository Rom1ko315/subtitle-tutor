You are implementing Task 5 of the plan docs\plans\2026-12-08-translation-context.md (overlay translation by Alt+T), in the git repo at [путь вне проекта]).

## Read first
1. Your task brief (the binding requirements, exact values verbatim): C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-5-brief.md
2. In docs\plans\2026-12-08-translation-context.md: the sections "Findings", "Global Constraints" and "Review Focus", and the Interfaces blocks of the other tasks (read other tasks only for their interfaces).
3. subtitle-tutor\CLAUDE.md (project conventions).

## Context from the controller
The owner's decision, to be recorded as a deferred idea (keep the wording close; it is the owner's text):

Отображение и панель — решение владельца (2026-12-08):
- Боковая панель — только диагностика и настройки: открыл, посмотрел или поменял, закрыл. Подробный статус, как сейчас, сохранить: по нему видно, что работает, что нет и что отвалилось.
- Что показывать на видео: две независимые галки в панели — «Оригинал» и «Перевод» (обе, одна или ни одной; только «Перевод» — обратные субтитры, например русская озвучка с английским текстом). Плюс «Запомнить для роликов на этом языке» — режим по умолчанию по языку видео.
- Умолчания по языку видео: для русских роликов «Оригинал» выключен (русские субтитры на экране не нужны — речь и так понятна), «Перевод» — по выбору; для английских «Оригинал» включён. Оба значения меняются в панели и запоминаются для языка.
- Подпись перевода зависит от языка видео: «на английский» или «на русский».
- Клавиша для быстрого вкл/выкл с последним выбранным набором; нынешние Alt+C и Alt+T свести к этой логике.
- Каждая настройка живёт в одном месте — в панели. Отдельной всплывашки по значку не делать; вернуться к ней, только если в панель придётся лазить слишком часто, и тогда лишь как пульт с теми же двумя галками.
- Открытый вопрос: транскрипт и разговор сейчас живут в панели. Если панель только для настроек, разговору (задача 12 волны C) нужно другое место. Решить до начала задачи 12.

Status: deferred, no implementation now. Note for the future implementer (one line): the 2026-12-08 translation work (plan docs/plans/2026-12-08-translation-context.md) makes the translation follow video time independently of which source paints the original line (sentence mode), which is what «только Перевод» needs.
Do not run npm test for this docs-only task; say so in the report.

## How to work
- Implement EVERY requirement of the brief completely. No stubs, no TODO placeholders, no "left for later", no partial implementations described as done. If something truly cannot be done, say so explicitly with the reason — that is acceptable; silently skipping is not.
- Follow existing code patterns. Do not refactor outside the task. Do not delete old features (disable by flags).
- Write the tests the brief asks for; run them; make them pass. Run the full unit suite once at the end: cd subtitle-tutor\server; npm test
- Use node --check on every changed classic JS file. For ES modules copy to a temp .mjs and node --check it.
- Never touch subtitle-tutor/server/data, server/settings.json, server/logs, server/tuned.json (use temp dirs in tests).
- Stay inside the repository: do not list or read Desktop, Downloads, [путь вне проекта]
- Do NOT run git add/commit (the .git dir is read-only in your sandbox); leave changes in the working tree — the controller reviews and commits them. Put a proposed commit message (Russian, one line, like the recent ones in git log) in the report.
- Do not install anything system-wide and do not add npm/pip dependencies.

## Report
Write the full report to C:\Users\adm\Desktop\subTutorV2\.superpowers\sdd\2026-12-08-translation-context\task-5-report.md containing:
1. A requirement checklist: EVERY requirement from the brief, one line each, marked [x] done with file:line evidence, or [ ] not done with the reason.
2. Tests: exact commands run and their final output summary (pass/fail counts).
3. Files changed; proposed commit message.
4. Concerns / doubts / anything the controller must check in a real browser.

Your final message: Status (DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT), files changed count, one-line test summary, concerns — under 15 lines.
