# Subtitle Tutor — заметки для Claude

Актуальное состояние, текущие задачи и риски смотри в **HANDOFF.md**.

## Стек
- Расширение Chrome MV3 (`extension/`): ES-модули без сборщика; `content.js` и `yt_main.js` — классические скрипты.
- Сервер (`server/`): Node ≥18 (используется `node:sqlite`), Express, CommonJS; Python-воркеры
  (faster-whisper, edge-tts) в `server/.venv`; Claude через Claude Code CLI; локальная LLM через LM Studio.
- Сервер слушает `127.0.0.1:8765` (`server/config.json`).

## Команды
- Установка: `powershell -ExecutionPolicy Bypass -File install.ps1`
- Сервер: `start.bat` (или `cd server; node server.js`)
- Тесты (сервер запущен, из `server/`): `node test/smoke.js`, `node test/learning.js`, `node test/local.js`
  — для learning использовать временную БД через `ST_LEARNING_DB`.
- Проверка синтаксиса: `node --check` для классических скриптов; ES-модули расширения — копией в `.mjs`.
- Расширение: `chrome://extensions` → загрузить распакованное `extension/`; после правок ⟳ (и F5 вкладки для content-скриптов).

## Соглашения
- Windows, PowerShell 5.1: без `&&`; `.ps1` с кириллицей — UTF-8 с BOM; `.bat` — только ASCII.
- Все строки UI — через `extension/i18n.js` (ключи ru и en вместе).
- Комментарии в коде — по-английски, кратко; общение с пользователем — по-русски.
- Видео в `D:\mov` — файлы пользователя, только чтение.
- Тесты не должны трогать реальный профиль `server/data/learning.db`; после тестов останавливать сервер.
