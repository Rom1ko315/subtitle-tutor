# Финальные правки (Claude, Sonnet)

1. Журнал повторов: server/learning/repeat.js — новая колонка repeats.started_at (миграция в init), start() пишет время; journal() считает метки сессии: id > start_mark_id, id <= start_mark_id следующего повтора того же видео, created_at < started_at + 6 ч (без started_at у старых строк — без времени). Формулировка и plurals без изменений.
   Тесты: server/test/conversation.test.js (сессия 6 ч; следующий повтор закрывает старую сессию). Test failed first: yes (колонки не было / счёт считал все метки).
2. marks.lateTextViaPlayer: server/config.json:16 false -> true. Читают: extension/background.js:190-192,564; content.js:1693-1721; yt_main.js:755,799. Путь ON уже покрыт: e2e/tests/marks.spec.js:382 (слепая метка -> текст через плеер, подписи вернулись), server/test/yt-overlay.test.js (opted-in player fallback). Добавлен тест на значение в config.json (conversation.test.js). Test failed first: yes. Жёстко закодированных false-по-умолчанию тестов нет (fake-server e2e сам задаёт значение). Логика CC-fix не тронута.
Команды: node --check learning/repeat.js OK; npm test: 414 pass / 0 fail; npx playwright test: 73 passed, 1 skipped.
В рабочей копии есть чужие правки (README*, CLAUDE.md, HANDOFF.md) — не мои.
Коммит: Журнал повторов считает метки только своей сессии (до следующего повтора, не дольше 6 ч); lateTextViaPlayer включён
