# Task 6 — субтитры поверх видео

## Чек-лист

Пути в этом разделе указаны относительно `subtitle-tutor/`.

- [x] Классический service worker загружает `bg-asr.js` через `importScripts`. `extension/manifest.json:10`, `extension/background.js:51`
- [x] Сессия распознавания принадлежит воркеру и привязана к вкладке, кадру и видео. `extension/bg-asr.js:92`, `extension/bg-asr.js:113`
- [x] Воркер принимает `cs:mse` и отправляет фрагменты в `POST [путь вне проекта]` последовательно. `extension/bg-asr.js:22`, `extension/bg-asr.js:181`, `extension/lib/asr-queue.js:11`
- [x] Content передаёт `cs:time` с `t`, `paused` и `rate` раз в секунду при активной ASR. `extension/content.js:681`, `extension/content.js:962`
- [x] Воркер вызывает `[путь вне проекта]` по секундным сообщениям, учитывает видео-время и курсор `since`. `extension/bg-asr.js:138`
- [x] Воркер отправляет `asr:lines` с репликами, `ahead` и `status` в кадр и рассылает их панели. `extension/bg-asr.js:52`, `extension/bg-asr.js:61`
- [x] Закрытие вкладки, навигация вкладки и замена документа в кадре вызывают остановку и `[путь вне проекта]`. `extension/bg-asr.js:81`, `extension/bg-asr.js:269`, `e2e/tests/overlay.spec.js:133`
- [x] Панель сохраняет захват звука вкладки и выбор вкладки через Chrome, если после запроса MSE-фрагменты не поступили. Оверлей работает на авторских дорожках и MSE. `extension/sidepanel.js:472`, `extension/sidepanel.js:565`, `extension/sidepanel.js:606`
- [x] `toggle-subs` зарегистрирована без предлагаемой комбинации. Назначение в `chrome:[путь вне проекта]` описано в README. `extension/manifest.json:47`, `extension/background.js:124`, `README.md:66`
- [x] `Alt+C` переключает субтитры на странице при закрытой панели. `extension/content.js:541`, `extension/content.js:855`, `e2e/tests/overlay.spec.js:53`
- [x] `Alt+T` запрашивает перевод текущей реплики вместе с соседними через воркер и показывает русский текст на 5 секунд. `extension/content.js:829`, `extension/bg-asr.js:260`, `e2e/tests/overlay.spec.js:120`
- [x] Новые сочетания оставляют ввод в `input`, `textarea` и `contenteditable` странице. Обработчик прежних сочетаний панели остаётся в том же обработчике клавиш. `extension/content.js:535`, `extension/content.js:855`
- [x] Первым источником служит английская дорожка из YouTube player response с `kind !== 'asr'`. Content запрашивает её отдельно от транскрипта панели. `extension/content.js:621`, `extension/content.js:916`, `extension/yt_main.js:273`
- [x] При включённых субтитрах и недоступной авторской дорожке используется MSE ASR. При выключенных субтитрах оверлей скрыт. `extension/content.js:598`, `extension/content.js:789`
- [x] Распознавание оверлея по умолчанию выключено. Значение по умолчанию для существующей настройки авто-ASR панели тоже выключено. `extension/content.js:502`, `extension/content.js:616`, `extension/sidepanel.js:26`
- [x] Выбор `true|false` записывается в `chrome.storage.local.subsByChannel` по `channelId` YouTube или hostname и применяется на следующем видео. `extension/content.js:608`, `extension/bg-asr.js:240`, `e2e/tests/overlay.spec.js:133`
- [x] `cs:mse`, `cs:time` и `asr:lines` идут через долгоживущий порт `asr`. `extension/content.js:646`, `extension/bg-asr.js:163`
- [x] Состояние сессии хранится в `chrome.storage.session`. При переподключении воркер запрашивает повтор буфера с init и начинает выборку с `since=0` после перезапуска. `extension/bg-asr.js:27`, `extension/bg-asr.js:67`, `extension/content.js:661`, `server/test/bg-asr.test.js:72`
- [x] Оверлей находится в закрытом Shadow DOM кадра основного видео. `extension/content.js:39`, `extension/content.js:694`, `e2e/tests/overlay.spec.js:94`
- [x] При `seeking` реплика и перевод очищаются. При `seeked` реплика выбирается заново по фактическому `video.currentTime`. `extension/content.js:240`, `extension/content.js:794`, `extension/content.js:821`
- [x] Оверлей закреплён в нижней части видео по центру. Полноэкранный контейнер учитывается, а `ResizeObserver` обновляет размеры. `extension/content.js:694`, `extension/content.js:739`, `extension/content.js:750`, `e2e/tests/overlay.spec.js:95`
- [x] Подпись ограничена двумя строками, имеет белый текст, тёмный полупрозрачный фон и шрифт, зависящий от высоты видео. `extension/content.js:702`, `extension/content.js:770`
- [x] Указатель проходит через оверлей. Каждое слово доступно как отдельная кнопка для будущего словаря. `extension/content.js:702`, `extension/content.js:773`, `e2e/tests/overlay.spec.js:94`
- [x] Выбор использует диапазон `[start−0.1, end+0.25]`, скрывает подпись между репликами и опирается на текущее время при скорости 1,25×. `extension/lib/cues.js:3`, `extension/content.js:794`, `e2e/tests/overlay.spec.js:72`
- [x] Пока распознавание активно и реплик ещё нет, показана небольшая точка состояния. `extension/content.js:690`, `extension/content.js:794`
- [x] Чистая библиотека `lib/cues.js` выбирает текущую реплику и соседей. Тесты покрывают границы и перемотку в обе стороны. `extension/lib/cues.js:14`, `extension/lib/cues.js:29`, `server/test/cues-lib.test.js:12`
- [x] Панель вызывает `bg:asr-start` и `bg:asr-stop`. Оверлей и панель разделяют один MSE-джоб вкладки. `extension/sidepanel.js:472`, `extension/bg-asr.js:205`, `e2e/tests/overlay.spec.js:148`
- [x] Транскрипт панели получает `asr:lines`, включая снимок уже распознанного при открытии. `extension/sidepanel.js:498`, `extension/sidepanel.js:526`, `extension/sidepanel.js:1979`, `e2e/tests/overlay.spec.js:148`
- [x] Отправка MSE, времени, журнал и отрисовка не зависят от `panelActive()`. `extension/content.js:119`, `extension/content.js:681`, `extension/content.js:794`, `extension/content.js:935`, `e2e/tests/watch.spec.js:5`
- [x] Новые строки для оверлея и команды локализованы на русском и английском. `extension/i18n.js:27`, `extension/i18n.js:145`, `extension/_locales/ru/messages.json:2`, `extension/_locales/en/messages.json:2`
- [x] E2E включает оверлей через `Alt+C` на `video.html`, проверяет `[путь вне проекта]`, показ реплик при 1× и 1,25× и перемотку назад. `e2e/tests/overlay.spec.js:53`
- [x] Fake server реализует `[путь вне проекта]`, `[путь вне проекта]` с двумя заданными репликами и полями состояния и `[путь вне проекта]`. `e2e/tests/fake-server.js:3`, `e2e/tests/fake-server.js:50`
- [x] Чистая очередь `lib/asr-queue.js` сохраняет порядок, отправляет init один раз на версию буфера и повторяет его после `status: 'none'` или переподключения. `extension/lib/asr-queue.js:3`, `extension/bg-asr.js:146`, `server/test/asr-queue-lib.test.js:5`, `server/test/bg-asr.test.js:72`
- [x] Локальный URL для журнала, стрима и перевода использует общий код чтения `settings.server` с заданным loopback по умолчанию. `extension/background.js:26`, `extension/background.js:34`, `extension/background.js:39`
- [x] Юнит-тесты проходят, весь изменённый JS проверен через `node --check`, манифест и локали разбираются и загрузились в Chrome. Команды приведены ниже.
- [ ] Проверка владельцем по записи экрана на реальном YouTube. Синхронизация, перемотка, 1,25× и fullscreen проверены в изолированном Chrome на локальном видео с подставными репликами. Для записи на YouTube с реальным Whisper нужен рабочий профиль владельца.

## Тесты

| Каталог | Команда | Итог |
|---|---|---|
| `subtitle-tutor/server` | `node --test test/cues-lib.test.js test/asr-queue-lib.test.js test/bg-asr.test.js` | 11 прошли, 0 упали |
| `subtitle-tutor/server` | `npm test` | 54 прошли, 0 упали, 0 пропущены |
| `subtitle-tutor/server` | `npm run test:integration` | 2 прошли, 0 упали, 2 пропущены. Whisper не перешёл в состояние ready за 60 секунд |
| `subtitle-tutor/e2e` | `npx playwright test` | 0 прошли, 5 остановились до выполнения тестов. Нет `ms-playwright/chromium-1255/chrome-win64/chrome.exe` |
| `subtitle-tutor/e2e` | `node --require $task6Preload node_modules/@playwright/test/cli.js test` | 5 прошли на установленном Chrome, 0 упали |
| Корень репозитория | `node --check $f` для классического и CommonJS JS. `Copy-Item -LiteralPath $f -Destination $tmp` и `node --check $tmp` для ES-модулей, где `$tmp` имеет расширение `.mjs` | 17 файлов, все прошли |
| Корень репозитория | `node -e "for (const f of process.argv.slice(1)) JSON.parse(require('node:fs').readFileSync(f, 'utf8'));" subtitle-tutor/extension/manifest.json subtitle-tutor/extension/_locales/en/messages.json subtitle-tutor/extension/_locales/ru/messages.json` | Все три JSON валидны |
| Корень репозитория | `git diff --check` | Код выхода 0 |

Для прогона на установленном Chrome `$task6Preload` указывал на временный файл `subtitle-tutor-task6-chrome.cjs`. Он подменял только способ запуска Playwright. Использовался установленный `[путь вне проекта]`, временный профиль существующего тестового harness, `ignoreDefaultArgs: ['--disable-extensions']` и `--enable-unsafe-extension-debugging`. Распакованное расширение загружалось командой CDP `Extensions.loadUnpacked`. Тесты и harness запускались из рабочей копии без изменения их конфигурации.

Отдельная проверка тем же Chrome через PowerShell heredoc и `node --require $task6Preload` подставляла локальные ответы на все запросы страницы YouTube. В плеере с английской автоматической, русской авторской и английской авторской дорожками оверлей показал английскую авторскую реплику. Зафиксирован один запрос авторской дорожки, ноль запросов `[путь вне проекта]`, выбор записан по `channelId`. Запросы к реальному YouTube не отправлялись.

## Файлы и коммит

Изменён 21 файл проекта, плюс этот отчёт.

- Расширение — `background.js`, `bg-asr.js`, `content.js`, `sidepanel.js`, `yt_main.js`, `mse_tap.js`, `manifest.json`, `i18n.js`, `_locales/en/messages.json`, `_locales/ru/messages.json`, `lib/asr-queue.js`, `lib/cues.js`, `lib/video-id.js`.
- Сервер и тесты — `server/stream-asr.js`, `server/test/asr-queue-lib.test.js`, `server/test/bg-asr.test.js`, `server/test/cues-lib.test.js`, `server/test/integration/smoke.test.js`.
- E2E и документация — `e2e/tests/fake-server.js`, `e2e/tests/overlay.spec.js`, `README.md`.

Предлагаемый коммит — `feat(extension): render video subtitles with background stream ASR`.

## Что проверить владельцу

- Записать экран на реальном YouTube. Проверить синхронизацию реплик, перемотку и 1,25×, в том числе при входе и выходе из полноэкранного режима. Локальный тест проверил fullscreen непосредственно на элементе `video`.
- Проверить видео с английской авторской дорожкой, для которой YouTube требует PO token. Запасной захват ответа плеера реализован и восстанавливает прежнее состояние CC. Локальная проверка прошла по ветке прямого ответа на timedtext.
- Повторить `npm run test:integration` при доступном Whisper и ffmpeg. Пропущен тест реального декодирования AAC с одним init-сегментом и повторным использованием заголовка.
- Открытие панели и её подключение к оверлею проверены в браузере. Для проверки запасного захвата нужен жест пользователя и разрешение Chrome на захват вкладки.
- Явно сохранённая настройка `autoAsr` панели по-прежнему учитывается. Новые профили получают `false`. Прямой запрос ASR из панели живёт до её закрытия, отключения или навигации. Выбор канала для оверлея сохраняется независимо.

## Fix round 1

Контроллер подтвердил 5 из 5 браузерных тестов и показ реплики реального Whisper поверх локального MSE-видео в `e2e/tests/real-server.spec.js` до этого раунда.

- [x] Смена `currentSrc`, временное исчезновение плеера и замена элемента на той же странице сохраняют ASR-сессию и реплики. При `ad-showing` и `ad-interrupting` оверлей скрывается, а аудиофрагменты и время не отправляются. Рекламные фрагменты исключены из повторной отправки. E2E пересоздаёт `MediaSource` и проверяет новый SourceBuffer, прежний серверный ID и отсутствие `[путь вне проекта]`. `extension/content.js:573`, `extension/content.js:610`, `extension/content.js:723`, `extension/mse_tap.js:82`, `e2e/tests/overlay.spec.js:148`
- [x] Воркер сообщает по порту `asr:stopped` с причиной. Оставшийся на странице iframe сбрасывает состояние стрима и повторно запускает распознавание для текущего видео, если настройка канала включена. `extension/bg-asr.js:81`, `extension/content.js:691`, `server/test/bg-asr.test.js:143`, `e2e/tests/overlay.spec.js:163`
- [x] На YouTube предпочтение читается и сохраняется только по `channelId`. Ранний `Alt+C` действует на текущее видео сразу. Выбор сохраняется после прихода метаданных нужного видео. Ключи доменов YouTube игнорируются. Это распространяется и на встроенные плееры `youtube-nocookie.com`. `extension/content.js:629`, `extension/lib/video-id.js:18`, `server/test/video-id-lib.test.js:8`
- [x] `Alt+T` переводит русскую реплику на английский, английскую на русский. `extension/bg-asr.js:262`, `server/test/bg-asr.test.js:169`, `README.md:67`
- [x] Кнопка слова снимает фокус после клика, чтобы пробел мог снова управлять плеером. `extension/content.js:774`
- [x] `lib/video-id.js` экспортируется через защиту CommonJS и импортируется в юнит-тестах. `extension/lib/video-id.js:42`, `server/test/video-id-lib.test.js:3`
- [x] Ресурс `i18n.js` использует динамический URL. `extension/manifest.json:13`
- [x] Запрос авторской дорожки возвращает ответ с ошибкой при несовпадении видео, отсутствии дорожки или недоступности её текста. Ожидание ограничено фактическими попытками запроса. `extension/yt_main.js:274`, `server/test/yt-overlay.test.js:35`

| Каталог | Команда | Итог |
|---|---|---|
| `subtitle-tutor/server` | `npm test` | 60 прошли, 0 упали, 0 пропущены |
| `subtitle-tutor` | `node --check $file` для `extension/content.js`, `extension/bg-asr.js`, `extension/mse_tap.js`, `extension/yt_main.js`, `extension/lib/video-id.js`, `e2e/tests/overlay.spec.js`, `server/test/bg-asr.test.js`, `server/test/video-id-lib.test.js`, `server/test/yt-overlay.test.js` | 9 из 9 прошли |
| `subtitle-tutor` | `node -e "const m = require('./extension/manifest.json'); if (!m.web_accessible_resources.every(r => r.use_dynamic_url === true)) process.exit(1); console.log('manifest.json OK');"` | Манифест разобран, флаг проверен |
| `subtitle-tutor/e2e` | `npx playwright test --list` | Найдено 8 тестов в 4 файлах, включая 2 новых сценария и real-server тест контроллера |

В этом раунде изменено 12 файлов проекта и дополнен этот отчёт. Конфигурация E2E и `e2e/tests/real-server.spec.js` сохранены. Браузерный прогон в этом раунде оставлен контроллеру. Нужна проверка двух новых E2E-сценариев, а также реальной рекламы YouTube и загрузки `i18n.js` через динамический URL.
