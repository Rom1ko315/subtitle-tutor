# Task 3 — тихий режим

## Чек-лист

- [x] Семь флагов `companionMode`, `proactive`, `assessment`, `recheck`, `quiz`, `evalTracking` и `dualSubtitles` имеют значение `false`. `subtitle-tutor/server/config.json:8`.
- [x] Панель читает флаги из объединённой конфигурации `GET /settings`. `subtitle-tutor/server/server.js:169`, `subtitle-tutor/extension/sidepanel.js:1582`.
- [x] `DEFAULTS.mode` равен `quiet`. `subtitle-tutor/extension/sidepanel.js:17`.
- [x] Сохранённое значение `companion` действует только с включённым `companionMode`. `subtitle-tutor/extension/sidepanel.js:33`.
- [x] `#btnHush` и `#hushChip` скрыты при выключенном `companionMode`. `subtitle-tutor/extension/sidepanel.js:1721`.
- [x] При выключенном `proactive` панель пропускает и таймер, и прямой вызов `askProactive()`. `subtitle-tutor/extension/sidepanel.js:34`, `subtitle-tutor/extension/sidepanel.js:1124`, `subtitle-tutor/extension/sidepanel.js:1171`.
- [x] При выключенном `proactive` сервер возвращает ровно `{skipped:true}` до вызова роутера модели. `subtitle-tutor/server/server.js:232`, `subtitle-tutor/server/test/quiet.test.js:98`.
- [x] При выключенном `assessment` скрыты баннер первого запуска и баннер продолжения теста. Для продолжения переоценки нужен также `recheck`. `subtitle-tutor/extension/learning-panel.js:87`.
- [x] Баннеры предложения, срока и полного теста проверяют флаги в `renderBanners()`. `subtitle-tutor/extension/learning-panel.js:87`, `subtitle-tutor/extension/learning-panel.js:109`.
- [x] Сообщение 🎉 об изменении уровня проверяет `assessment` и `recheck`. `subtitle-tutor/extension/learning-panel.js:80`.
- [x] При выключенном `recheck` ответ `GET [путь вне проекта]` содержит `recheck: null` и `lastChange: null`. `subtitle-tutor/server/learning/routes.js:108`, `subtitle-tutor/server/test/quiet.test.js:63`.
- [x] Первый `GET [путь вне проекта]` в тихом режиме создаёт профиль `self` с выбором `subs` (3.5). Повторное чтение сохраняет существующую оценку и настройки. `subtitle-tutor/server/learning/routes.js:92`, `subtitle-tutor/server/learning/routes.js:101`, `subtitle-tutor/server/test/quiet.test.js:63`.
- [x] В настройках есть один селект «Мой уровень» с тремя локализованными вариантами «простое», «с субтитрами», «без субтитров». Он отправляет выбранный вариант в `POST [путь вне проекта]`. `subtitle-tutor/extension/sidepanel.html:82`, `subtitle-tutor/extension/i18n.js:34`, `subtitle-tutor/extension/i18n.js:148`, `subtitle-tutor/extension/learning-panel.js:44`.
- [x] В тихом режиме селект служит единственным элементом управления уровнем. Чип, оценка и история в «Моём прогрессе», а также входы в тест скрыты. `subtitle-tutor/extension/learning-panel.js:29`, `subtitle-tutor/extension/learning-panel.js:71`, `subtitle-tutor/extension/learning-panel.js:245`.
- [x] При выключенном `quiz` кнопка `#btnQuiz` скрыта, а `quiz()` возвращает управление до обращения к словарю. `subtitle-tutor/extension/sidepanel.js:1729`, `subtitle-tutor/extension/sidepanel.js:1818`.
- [x] При выключенном `evalTracking` системный промпт чата не добавляет `learnerSection`, `[LEARNER PROFILE]` и инструкцию `"eval"`. `subtitle-tutor/server/router.js:327`, `subtitle-tutor/server/prompts.js:110`, `subtitle-tutor/server/test/quiet.test.js:85`.
- [x] Схема ответа, передаваемая Claude CLI, исключает свойство `eval` при выключенном `evalTracking`. `subtitle-tutor/server/prompts.js:73`, `subtitle-tutor/server/claude.js:112`.
- [x] При выключенном `evalTracking` чат не вызывает `passive.recordEval` и `passive.noteUtterance`. `subtitle-tutor/server/router.js:371`, `subtitle-tutor/server/test/quiet.test.js:104`.
- [x] Подсказка `levelNote` и принудительный `open_assessment` через `REASSESS_RE` проверяют флаги. Команда `open_assessment` из ответа модели отбрасывается при выключенном `assessment`. `subtitle-tutor/server/router.js:352`, `subtitle-tutor/server/router.js:366`, `subtitle-tutor/server/test/quiet.test.js:104`.
- [x] При выключенном `dualSubtitles` пакетный перевод строк по умолчанию выключен. Явный переключатель `paneTrans` работает и запоминается. `subtitle-tutor/extension/sidepanel.js:1333`, `subtitle-tutor/extension/sidepanel.js:1475`, `subtitle-tutor/extension/sidepanel.js:1556`.
- [x] Alt+клик на тексте `.ln` отправляет одну строку в `POST [путь вне проекта]` и показывает перевод под ней на пять секунд. Обычный клик по слову открывает словарь. `subtitle-tutor/extension/sidepanel.js:1364`, `subtitle-tutor/extension/sidepanel.js:1460`.
- [x] Тест промпта с `evalTracking:false` проверяет отсутствие `"eval"` и `LEARNER PROFILE`. `subtitle-tutor/server/test/quiet.test.js:85`.
- [x] HTTP-тест профиля подтверждает `recheck:null` и создание `subs`. Тест импортирует Express-приложение с временной БД. `subtitle-tutor/server/test/quiet.test.js:11`, `subtitle-tutor/server/test/quiet.test.js:63`.
- [x] HTTP-тест `/proactive` подтверждает `{skipped:true}` и отсутствие вызова модели. `subtitle-tutor/server/test/quiet.test.js:98`.
- [x] `rg` нашёл существующий код companion, proactive, assessment, recheck, quiz, eval и пакетного перевода. `subtitle-tutor/extension/sidepanel.js:1154`, `subtitle-tutor/server/router.js:384`, `subtitle-tutor/server/learning/routes.js:50`, `subtitle-tutor/extension/learning-panel.js:87`, `subtitle-tutor/extension/sidepanel.js:1818`, `subtitle-tutor/server/prompts.js:10`, `subtitle-tutor/extension/sidepanel.js:1394`.
- [x] Перевод строк, обычный перевод, очистка, сегментация и словарь используют локальную обработку. При недоступной модели очистка сохраняет исходные строки, а сегментация применяет правила. `subtitle-tutor/server/router.js:54`, `subtitle-tutor/server/router.js:93`, `subtitle-tutor/server/test/quiet.test.js:124`.

## Проверки

Из `subtitle-tutor/server`:

- `node --test test/quiet.test.js` — 6 прошли, 0 упали, 0 пропущены.
- `npm test` (запускает `node --test "test/*.test.js"`) — 13 прошли, 0 упали, 0 пропущены.
- `npm run test:integration` (запускает `node --test "test/integration/*.test.js"`) — 2 прошли, 0 упали, 2 пропущены. `GET /health` и родительский smoke-тест прошли. Распознавание WAV и фрагментированного AAC пропущено с сообщением `Whisper did not become ready in 60 s`.

Из `subtitle-tutor`:

- `node --check server/claude.js`, `node --check server/learning/routes.js`, `node --check server/prompts.js`, `node --check server/router.js`, `node --check server/server.js`, `node --check server/test/quiet.test.js` — все 6 прошли.
- `node --check <temp>/i18n.mjs`, `node --check <temp>/learning-panel.mjs`, `node --check <temp>/sidepanel.mjs` на временных копиях соответствующих файлов `extension/*.js` — все 3 прошли.
- `node -e "JSON.parse(require('node:fs').readFileSync('server/config.json','utf8'))"` — JSON разобран, код выхода 0.
- `git diff --check -- extension server` — код выхода 0.

## Файлы

- `subtitle-tutor/extension/i18n.js`
- `subtitle-tutor/extension/learning-panel.js`
- `subtitle-tutor/extension/sidepanel.html`
- `subtitle-tutor/extension/sidepanel.js`
- `subtitle-tutor/server/claude.js`
- `subtitle-tutor/server/config.json`
- `subtitle-tutor/server/learning/routes.js`
- `subtitle-tutor/server/prompts.js`
- `subtitle-tutor/server/router.js`
- `subtitle-tutor/server/server.js`
- `subtitle-tutor/server/test/quiet.test.js`
- `.superpowers/sdd/2026-12-06-rework-v2-impl/task-3-report.md`

Предлагаемый коммит — `feat: make quiet mode the Subtitle Tutor default`.

## Проверки для контроллера

- В Chrome открыть панель с сохранённым `mode: companion` и всеми семью флагами по умолчанию. Проверить скрытые кнопки и баннеры, отсутствие запросов `/proactive`, отсутствие автоматической паузы и сохранение каждого из трёх вариантов уровня после повторного открытия.
- На видео с репликами проверить Alt+клик при выключенном пакетном переводе. В Network должен быть запрос с одной строкой. Перевод должен пережить перерисовку списка реплик и исчезнуть через пять секунд. Обычный клик по слову должен открывать словарь. Проверить включение и сохранение пакетного перевода.
- Проверить совместимость старых функций в отдельном тестовом профиле после включения флагов. При включённом `assessment` новый профиль проходит прежний сценарий первого запуска. Тихий профиль создаётся автоматически при выключенном `assessment`.
- Повторить `npm run test:integration` в среде с рабочим Whisper/CUDA и ffmpeg, чтобы проверить оба пути распознавания.
- В этой сборке конфигурация чата по умолчанию выбирает Claude. Переход чата на роль LM Studio с `gemma-4-12b-it-qat` относится к отдельной работе с маршрутизацией моделей. В Task 3 проверены тихий промпт, схема Claude CLI и локальные операции над текстом.

## Fix round 1

- Явная команда `pause` из ответа `/chat` выполняется в обоих режимах и отменяет автоматическое возобновление после ответа. Пауза при начале речи по-прежнему требует companion. При выборе «пауза» тихий режим также пропускает приглушение звука, поскольку в этом случае завершение записи не восстанавливает громкость. `subtitle-tutor/extension/sidepanel.js:925`, `subtitle-tutor/extension/sidepanel.js:1064`.
- Ручной выбор «Мой уровень» отправляет `force: true`, в том числе до загрузки `/settings`. HTTP-тест проверяет, что ручной выбор применяется к профилю с источником `test`. `subtitle-tutor/extension/learning-panel.js:44`, `subtitle-tutor/server/test/quiet.test.js:85`.
- Новый HTTP-тест временно включает `proactive` и `assessment` подстановкой конфигурации. Он подтверждает один вызов роутера при `POST /proactive` и ответ 200 с `{inProgress:false}` для `GET [путь вне проекта]`. `subtitle-tutor/server/test/quiet.test.js:110`.

Проверки после восстановления записи:

- `npm test` из `subtitle-tutor/server` — `tests 14`, `pass 14`, `fail 0`, `skipped 0`. Первый запуск в режиме чтения завершился с `EPERM` при создании временных каталогов, итоговый запуск прошёл.
- `node --check server/test/quiet.test.js`, `node --check <temp>/sidepanel.mjs`, `node --check <temp>/learning-panel.mjs` из `subtitle-tutor` — все три проверки прошли с кодом 0. Для двух модулей использовались временные копии.
- `node -` из `subtitle-tutor` с проверками функций панели через `node:vm` и подставными зависимостями — код 0. Вывод:

  ```text
  PASS quiet chat pause suppresses auto-resume
  PASS speech-triggered pause is companion-only
  PASS manual level change forces the selection before settings load
  ```

- `git diff --check -- extension/sidepanel.js extension/learning-panel.js server/test/quiet.test.js` из `subtitle-tutor` — код 0.

В Chrome проверить явную паузу в текстовом и голосовом чате и ручную смену уровня в профиле с результатом теста.
