# Задача 1. Закрытие окна сервера

Статус **DONE_WITH_CONCERNS**.

## Требования брифа

- [x] После успешной загрузки в `prepare()` повторно получить список экземпляров и сохранить ID в `state.owned` как `Map<key, instanceIds[]>`. Заранее загруженные экземпляры не попадают в карту. `subtitle-tutor/server/lmstudio.js:23,127,410`.
- [x] Удалить ID после успешной выгрузки при смене роли, перезагрузке или простое. Уточнить комментарий в `prepare()`. `subtitle-tutor/server/lmstudio.js:239,245,360,382,392,431`.
- [x] `unloadOwned({ timeoutMs = 3000 } = {})` возвращает `Promise<{ unloaded: string[], failed: string[] }>`. Для каждого ID параллельно выполняется REST POST на `${apiRoot()}[путь вне проекта]` с телом `{instance_id}` и `AbortSignal.timeout(timeoutMs)`. `model_not_found` считается успехом, ошибки возвращаются в `failed`, на каждую модель пишется одна строка, CLI не вызывается. `subtitle-tutor/server/lmstudio.js:272,290,300,329`.
- [x] Идемпотентный асинхронный shutdown пишет `shutting down (<reason>)`, останавливает Whisper, TTS, монитор ресурсов и диагностику, ждёт `unloadOwned({ timeoutMs: 3000 })`, пишет итог и завершает процесс с кодом 0. Принудительный выход через 4,5 с. Повторный сигнал игнорируется. `subtitle-tutor/server/server.js:519`.
- [x] В основной точке входа зарегистрированы SIGINT, SIGTERM, SIGHUP, SIGBREAK и IPC disconnect. `subtitle-tutor/server/server.js:559,565`.
- [x] Запись в серверный журнал синхронная через `fs.appendFileSync`. `subtitle-tutor/server/log.js:27`.
- [x] Тесты используют временный профиль, подменяют `fetch` и `runLms`, проверяют владение при загрузке, сохранение внешней модели, удаление владения при смене роли и простое. `subtitle-tutor/server/test/close-window.test.js:12,50,77,91`.
- [x] Тесты проверяют параллельные REST-запросы по всем ID, `model_not_found`, таймаут зависшего запроса и тела ответа, возврат ошибок и обработку активной загрузки при завершении. `subtitle-tutor/server/test/close-window.test.js:210,237,253`.
- [x] Тесты с подменой выхода и таймеров проверяют однократный вызов shutdown, выход при зависшей выгрузке и обработчики SIGHUP/SIGBREAK через экспортированную функцию регистрации. `subtitle-tutor/server/test/close-window.test.js:272,285,305,318`.
- [x] Выполнены `npm test` и `node --check`. Результаты ниже.
- [ ] Повторная живая проверка WM_CLOSE после fix round остаётся у контроллера, как указано в брифе. До этого раунда он подтвердил выгрузку модели сервера за 0,7 с и сохранение заранее загруженной модели.

## Fix round

- [x] K1. Автоматические действия выгружают только принадлежащие серверу экземпляры. При простое и в экономном профиле монитор использует состояние обычного опроса. При внешнем экземпляре экономный профиль отдаёт причину через `/status` и пишет её в журнал один раз при переходе в это состояние. Повторные опросы при неизменном состоянии выполняют один discovery за тик. Панель показывает одну строку по текущей локали. `subtitle-tutor/server/lmstudio.js:147,245,360,431`, `subtitle-tutor/server/resources.js:59,68,111`, `subtitle-tutor/server/server.js:193`, `subtitle-tutor/extension/i18n.js:23,149`, `subtitle-tutor/extension/sidepanel.js:1717`.
- [x] K2. `POST [путь вне проекта]` выгружает экземпляры обеих ролей, включая внешние. В текущей ветке не было привязки маршрута к панели, поэтому добавлена кнопка «Выгрузить» в настройках ресурсов. `subtitle-tutor/server/lmstudio.js:245,431`, `subtitle-tutor/server/server.js:473`, `subtitle-tutor/extension/sidepanel.html:124`, `subtitle-tutor/extension/sidepanel.js:1877`.
- [x] K2. Подтверждённое `POST [путь вне проекта]` выгружает внешнюю модель и загружает её с рассчитанным контекстом. Новый экземпляр попадает в `state.owned`. `subtitle-tutor/server/server.js:463`, `subtitle-tutor/server/lmstudio.js:371,382,410`.
- [x] K2. Смена профиля сохраняет внешнюю модель и пишет причину. При готовом профиле Node проверяет владение перед перезагрузкой. При пересчёте Python получает список принадлежащих серверу ID и откладывает замер Gemma, если для него нужна выгрузка внешнего экземпляра. Выгрузкой в экономном профиле занимается монитор. `subtitle-tutor/server/server.js:106,212`, `subtitle-tutor/server/lmstudio.js:371`, `subtitle-tutor/server/autotune.py:350,361,536,560`.
- [x] K3. Добавлены тесты экономного профиля и частоты опроса, явной выгрузки, подтверждённой перезагрузки и смены профиля. Все прежние close-window тесты проходят. `subtitle-tutor/server/test/close-window.test.js:121,152,164,179`.
- [x] K4. Короткий комментарий над функциями владения поясняет автоматическую и ручную выгрузку. `subtitle-tutor/server/lmstudio.js:231`.

## Проверки

Команды Node и npm запускались из `subtitle-tutor/server`. Для npm использовался `cmd.exe /d /c npm test`.

| Команда | Итог |
| --- | --- |
| `node --test test/close-window.test.js` | 13 прошли, 0 падений, 0 пропусков, 0 отмен |
| `npm test` (финальный прогон) | 243 прошли, 0 падений, 0 пропусков, 0 отмен |
| `node --check lmstudio.js`, `node --check log.js`, `node --check resources.js`, `node --check server.js`, `node --check test/close-window.test.js`, `node --check test/local-only.test.js` | 6 из 6, код 0 |
| `node --check C:/Users/adm/Desktop/subTutorV2/.superpowers/sdd/2026-12-08-close-window/syntax-h5Wj5w/i18n.mjs`, `node --check C:/Users/adm/Desktop/subTutorV2/.superpowers/sdd/2026-12-08-close-window/syntax-h5Wj5w/sidepanel.mjs` | 2 из 2, код 0. Временные копии удалены |
| `git diff --check -- subtitle-tutor/server/ subtitle-tutor/extension/sidepanel.html subtitle-tutor/extension/sidepanel.js subtitle-tutor/extension/i18n.js` из корня | Код 0 |
| `.venv/Scripts/python.exe --version`, `py -3 --version` | Локальная .venv не смогла запустить базовый Python, launcher не нашёл установленный Python. Проверка Python-ветки вживую остаётся у контроллера |

## Изменённые файлы

В этом раунде изменено восемь файлов проекта и обновлён этот отчёт.

- `subtitle-tutor/server/lmstudio.js`
- `subtitle-tutor/server/resources.js`
- `subtitle-tutor/server/server.js`
- `subtitle-tutor/server/autotune.py`
- `subtitle-tutor/server/test/close-window.test.js`
- `subtitle-tutor/extension/i18n.js`
- `subtitle-tutor/extension/sidepanel.html`
- `subtitle-tutor/extension/sidepanel.js`

В общий коммит задачи входят также `subtitle-tutor/server/log.js` и `subtitle-tutor/server/test/local-only.test.js` из первого раунда. Ветка `diag-memory`. Изменения оставлены в рабочем дереве.

Предлагаемое сообщение коммита

`Выгружать свои модели LM Studio при закрытии окна и сохранить ручное управление`

## Проверки контроллера

- В реальной панели проверить обе локали в экономном профиле, затем нажать «Выгрузить» при внешней модели и проверить исчезновение строки. С заранее загруженной моделью другого контекста подтвердить перезагрузку и проверить новый контекст и владение.
- С заранее загруженной моделью сменить профиль на ранее не рассчитанный. Node-тест проверяет маршрут с подменённым процессом Python и уже рассчитанными параметрами. Для ветки без кэша проверить, что Python сохраняет внешнюю модель, а сервер пишет причину один раз.
- Повторить WM_CLOSE с принадлежащей серверу и заранее загруженной моделями. Сверить строки завершения и вывод `lms ps`. Пометка о загрузке, которая завершилась позднее таймаута, остаётся в журнале.
