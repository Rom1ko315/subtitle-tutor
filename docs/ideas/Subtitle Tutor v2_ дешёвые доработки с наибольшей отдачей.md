# Subtitle Tutor v2: что доработать дёшево и с наибольшей отдачей (исследование для задания исполнителю)

Главный вывод: самые выгодные доработки — не новые «учебные» функции, а качество и форма того, что уже показывается на экране. Это чистый текст Whisper без выдуманных строк, субтитры, нарезанные по нормам читаемости, необязательный режим «частичных синхронных субтитров» вместо полных и аудиокусок «слова слились» прямо в разборе. Эти четыре вещи опираются на самые надёжные данные из найденных, укладываются в S–M и не нарушают ни одного «правила против духоты».

## TL;DR

- Субтитры на языке озвучки — самое доказанное звено проекта (метаанализы 2013 и 2025 годов, эффект средний–крупный). Русский перевод по запросу, а не по умолчанию, тоже подтверждён данными: родные субтитры мешают слуху привыкать к чужой речи. Значит, основу трогать не надо, а вкладываться стоит в постепенный отказ от полного текста: частичные синхронные субтитры, размытие до нажатия, учёт доли часов без субтитров.
- Первыми я бы сделал пять вещей: (1) настройки Whisper против выдуманных строк и подсказку названием ролика через hotwords; (2) нарезку реплик по нормам Netflix (≤42 знаков в строке, ≤2 строк, ≤20 знаков в секунду) по времени слов; (3) необязательный режим «частичные субтитры / размытие до клавиши»; (4) аудиокусок и «сначала послушай — потом текст» в пункте «слова слились»; (5) сухую строку «доля часов без субтитров» в журнале.
- Поправить стоит три вещи: выбывание из пула «после нескольких встреч» — слишком рано (у Webb заметный прирост начинается около 10 встреч, а полное знание требует больше); «контрольную сцену» лучше брать новым отрывком из того же источника, а не одним и тем же; цифры часов Dreaming Spanish — это оценка компании для пары англ.→исп., а не научные данные, и для русскоязычного с базой B1–B2 они почти ничего не говорят.

## Key Findings

1. **Субтитры на английском при английской озвучке работают, и это сильные данные.** В метаанализе Montero Perez и соавт. (2013) эффект на понимание на слух и на лексику крупный (g = 0.87 для лексики).\[1\] Обновлённый метаанализ Kurokawa, Hein и Uchihara (2025, Language Learning; 49 исследований, 89 размеров эффекта) даёт для лексики эффект поменьше, но надёжный: g = 0.56. Сильнее всего выигрывают учащиеся среднего уровня (g = 0.81), то есть как раз владелец. В абсолютных цифрах это скромно: группы с субтитрами усваивали около 14% новых слов, без субтитров — около 11%. Субтитры помогают прежде всего запомнить форму слова (как оно выглядит и звучит), а значение — слабее.\[2\]
2. **Русские субтитры при английской речи вредят именно слуху.** Mitterer и McQueen (2009, PLoS ONE): голландцы после 25 минут фильма с незнакомым шотландским или австралийским акцентом лучше разбирали новые фразы, если смотрели с английскими субтитрами, и хуже — с голландскими.\[3\]\[4\] Эффект небольшой (d ≈ 0.35, N = 40), но повторная работа Birulés-Muntané и Soto-Faraco (2016, PLoS ONE) подтвердила главное. В ней студенты среднего уровня смотрели часовую серию; после испанских субтитров у них были самые низкие результаты на слух и никакого прироста, то есть субтитры на родном языке блокируют привыкание к звучанию. Текущее решение «русский только по Alt+T» данные поддерживают.\[5\]
3. **«Только ключевые слова» вместо полных субтитров — плохая идея, а «частичные синхронные» — перспективная.** Montero Perez, Peters и Desmet (2014, ReCALL; 226 студентов) показали: полные субтитры лучше и ключевых слов, и отсутствия субтитров для общего понимания, ключевые слова не лучше пустого экрана, а учащиеся сочли их «очень отвлекающими».\[6\] Другой вариант — partial and synchronized captioning (PSC, частичные синхронные субтитры) Mirzaei и соавт.: на экране меньше 30% слов, каждое появляется ровно в момент произнесения, отбираются редкие, быстро произнесённые и трудные для распознавания слова. Понимание при этом было на уровне полных субтитров, а на новом отрывке без субтитров результат был выше, чем в других условиях (58 студентов, лекции TED).\[7\] Оговорка того же круга авторов: тем, кто сильно полагается на текст, лучше полные субтитры, а тем, кто меньше, — частичные.\[8\] Поэтому режим должен быть необязательным.
4. **Подчёркивание выражений из пула подтверждается частично.** Puimège, Montero Perez и Peters (2023, Second Language Research; айтрекинг) показали: подчёркнутые многословные выражения в субтитрах получают больше внимания и лучше вспоминаются по форме.\[9\]\[10\] Приблизительная репликация Majuddin, Boers и Siyanova-Chanturia (Language Teaching, онлайн 2024) заключает, что эффект выделения в субтитрах «скромный». Учащимся с малым словарным запасом выделение не помогало, а у слабых учащихся оно ухудшало понимание содержания. Для владельца уровня B1–B2 и для выражений, которые он сам отметил, подчёркивание оправдано, но его стоит держать редким.
5. **Повторы нужны, но «несколько» — это мало.** Метаанализ Uchihara, Webb и Yanagisawa (2019; 26 исследований, N = 1918) нашёл средний эффект числа встреч на случайное усвоение (r = .34). Эффект сильнее при встречах, разнесённых во времени, и при визуальной поддержке.\[11\] Webb (2007) пишет буквально, что при десяти встречах в контексте «может быть» заметный прирост, а для полного знания слова нужно больше десяти.\[12\] Пересмотр одного и того же ролика с субтитрами в метаанализе 2025 года лексике не добавил: один просмотр g = 0.54, два — g = 0.53.\[2\]
6. **Речь с ИИ-собеседником в среднем помогает, но данные шумные.** Трёхуровневый метаанализ диалоговых систем Hou и Min (2026, ReCALL; 16 исследований) даёт g = 0.61. Метаанализ Gao, Shi и Zhang «Beyond AI alone» (Educational Technology Research and Development, 2026; 349 размеров эффекта из 76 отчётов) даёт g = 1.05 (после исключения влиятельных наблюдений — 0.91), а при учёте только сравнений с контрольной группой — g = 0.75: замеры «до/после» без контроля завышают эффект. Для правки ошибок есть метаанализ Lyster и Saito (2010; 15 классных исследований, 827 человек).\[13\] Все виды правки работают (d = 0.74), «подсказки» (prompts — переспрос, просьба поправиться самому) в классе эффективнее, чем recasts (естественный перефраз), но у взрослых разница между ними не видна.\[14\]\[15\] Значит, 0–2 recast-правки за реплику — разумный выбор.
7. **Осознанная работа в малых дозах оправдана, и цифры это подтверждают.** В метаанализе Norris и Ortega (2000; 49 исследований) явное обучение дало в среднем d = 1.13, неявное — d = 0.54.\[16\]\[17\] Это две отдельные средние, а не одно прямое сравнение. Для слитной речи есть упражнения на декодирование (чаще всего диктант и работа с произношением). В метаанализе Jia и Hew (2021, Educational Research Review; 13 исследований, N = 691) их эффект против обучения без декодирования — g = 0.55, без признаков публикационного смещения; сильнее всего выигрывали учащиеся элементарного уровня. Пункт «слова слились» — самое ценное место, где такую работу можно добавить без упражнений.

## Details

### Быстрые победы (по убыванию «польза / срок»)

Звёздочкой ★ отмечены пять пунктов, которые я бы сделал первыми.

**1 ★. Whisper: отсечь выдуманные строки и подсказывать названием ролика.** Цена: S.
- *Суть.* Включить `vad_filter=True` (в `WhisperModel.transcribe` по умолчанию выключен), поставить `condition_on_previous_text=False`, чтобы одна неудачная строка не «заражала» следующие окна, и `hallucination_silence_threshold≈2` (работает только при `word_timestamps=True`, а они уже есть).\[18\]\[19\] Сегменты с низким `avg_logprob`, высоким `no_speech_prob` или высоким `compression_ratio` помечать, а не показывать как обычные. Подсказку с названием, каналом и описанием ролика передавать через `hotwords`: они применяются к каждому окну.\[20\] Это заодно решает известную проблему с потерей пунктуации, когда подсказкой служат две предыдущие строки без неё.
- *Опора.* Описание параметров в документации и обсуждениях faster-whisper (по вторичным разборам и issue). Надёжность: средняя, это инженерная практика, а не исследование. Есть и прямая связь с обучением: Mirzaei и соавт. показали, что слова, на которых ошибается распознавание, во многом совпадают с теми, что трудны на слух учащемуся.\[21\]\[22\]
- *Правила.* Проходит: невидимо для владельца.
- *Риск.* VAD может подрезать края слов; при выключенном `condition_on_previous_text` ослабнет связность текста.\[23\] Проверять на 3–4 «трудных» роликах (музыка, тишина, перебивки).

**2 ★. Нарезка реплик по нормам читаемости.** Цена: S–M.
- *Суть.* Собирать реплики из слов Whisper так: не больше 42 знаков в строке, не больше 2 строк, скорость не выше примерно 20 знаков в секунду, показ не короче 5/6 секунды и не дольше 7 секунд.\[24\]\[25\] Резать по смысловым границам (пауза, знак препинания, перед союзом или предлогом), не разрывая выражения из пула. Если реплика слишком быстрая, не сокращать текст (для ученика важна дословность), а давать ей «довисеть» до начала следующей.
- *Опора.* Руководство Netflix по английским субтитрам: 42 знака, 2 строки, 20 знаков в секунду для взрослых.\[26\] BBC Subtitle Guidelines (версия 1.2.5, по пересказам): 37 знаков в строке в эфире (наследие телетекста), онлайн — 68% ширины кадра 16:9, 160–180 слов в минуту. Надёжность: сильная как отраслевой стандарт. Отдельных данных именно для изучающих язык я не нашёл, поэтому «довисание» — моё допущение.
- *Правила.* Проходит.
- *Риск.* Сдвиг синхронности. Нужен тест «субтитр не уходит раньше последнего слова».

**3 ★. Необязательный режим «частичные синхронные субтитры» и размытие до клавиши.** Цена: M.
- *Суть.* Третий режим показа рядом с «Оригиналом» и «Переводом». Видны только слова, которые вероятно трудны: редкие по wordfreq (вне примерно 3000 самых частых), с низкой вероятностью у Whisper, выражения из пула. Каждое слово появляется в момент произнесения, остальная строка скрыта или размыта и открывается удержанием клавиши (или наведением мыши, как в asbplayer, где размытие снимается при наведении).\[27\] Включается одной галкой в панели и запоминается по каналу.
- *Опора.* PSC у Mirzaei и соавт. (2014, 2017): меньше 30% текста, понимание как с полными субтитрами, лучше перенос на отрывок без субтитров.\[28\]\[29\] Против ключевых слов — Montero Perez и соавт. (2014).\[6\] Надёжность: средняя (малые выборки, лекции TED, а не сериалы).
- *Правила.* Проходит при условии «выключено по умолчанию» и «ноль действий»: подглядывание — по желанию.
- *Риск.* Это прямая проверка гипотезы «понимаю на слух без текста», и владельцу может показаться, что стало тяжелее. Если режим раздражает, его не используют, и это нормально по правилу 7.

**4 ★. «Слова слились»: аудиокусок и «сначала послушай — потом текст».** Цена: M.
- *Суть.* При метке сохранять из уже перехваченного потока 4–6 секунд звука вокруг метки (ffmpeg уже есть) — это несколько килобайт в Opus. В пункте разбора «слова слились» дать кнопку «▶ кусок» (только этот фрагмент, плеер не трогается), текст под спойлером («показать») и кнопку «чётко», где Kokoro произносит ту же фразу раздельно. Никаких полей для ввода и оценок: человек слушает, открывает текст, слушает снова.
- *Опора.* Исследования обучения слитной речи (Field, «диагностический подход»; работы о редуцированных формах). Обучение декодированию с диктантом стабильно улучшает распознавание слитной речи: сводный эффект g = 0.55 по 13 исследованиям (Jia и Hew, 2021). Надёжность: средняя (у продвинутых учащихся эффект, вероятно, меньше).
- *Правила.* Проходит: только внутри разбора, по клику, без проверки ответа. Плеер не управляется, так что запрет на автоповторы не нарушен.
- *Риск.* Хранение аудио; нужен лимит, например последние 200 кусков. Это ближе всего к «упражнению», поэтому строго без ввода и без счётчиков.

**5 ★. Сухая строка «без субтитров / частичные / полные» в журнале.** Цена: S.
- *Суть.* Кроме часов английского считать долю времени, когда свои субтитры были выключены, частичные или полные. Показывать одной строкой рядом с часами, без оценок и целей.
- *Опора.* Цель владельца — «понимать на слух без текста». Метаанализы показывают пользу субтитров, но не перенос на просмотр без них, а работы о зависимости от субтитров говорят, что отказ от текста надо отслеживать отдельно. Надёжность: вывод от данных, мнение.
- *Правила.* Проходит (правило 8: сухая статистика).
- *Риск.* Может восприниматься как цель. Формулировка должна быть нейтральной, без стрелок «лучше» и «хуже».

**6. llama-server: JSON-схема ответа и кэш общей части промпта.** Цена: S (в рамках уже запланированного перехода).
- *Суть.* В запросах разбора и словаря передавать `json_schema`: не больше 3 пунктов, тип пункта из трёх значений, поле «неясно».\[30\]\[31\] Тогда ответ модели всегда разбирается, и код ремонта ответов можно выключить флагом. Для перевода держать неизменный «префикс» (инструкция, небольшой глоссарий из пула и имён из названия ролика), а соседние реплики класть в конец: llama-server с `cache_prompt` (включено по умолчанию) пересчитывает только новую часть.\[30\]\[32\]
- *Опора.* README llama-server: `json_schema` и `grammar` на запрос, `cache_prompt`, `--cache-reuse`, слоты.\[33\]\[34\] Надёжность: сильная (документация).
- *Правила.* Проходит.
- *Риск.* Жёсткая схема у малой модели иногда даёт формально верный, но пустой ответ. Поле «неясно» должно быть допустимым значением.

**7. Пул: выбывание по «разнесённым встречам», а не по «нескольким».** Цена: S.
- *Суть.* Выражение выбывает из пула не после нескольких встреч, а примерно после 10 встреч без новой метки, причём встречи должны приходиться хотя бы на 3 разных дня. Подчёркивать не больше 1–2 выражений на реплику.
- *Опора.* Webb (2007): около 10 встреч для заметного прироста, больше — для полного знания.\[12\] Uchihara и соавт. (2019): разнесённость усиливает эффект.\[11\] Репликация 2024 года: выделение в субтитрах даёт скромный эффект и может мешать пониманию.\[35\] Надёжность: средняя–сильная.
- *Правила.* Проходит.
- *Риск.* Пул разрастается. Тогда ограничить его размер и выбрасывать самые старые выражения.

**8. Разговор: иногда переспрашивать вместо перефраза и начинать с пересказа.** Цена: S (только промпт).
- *Суть.* Разрешить модели в 0–2 правках иногда использовать естественный переспрос («Sorry — you mean he quit, or he got fired?»), когда ошибка мешает смыслу, вместо готового перефраза. Добавить второй вариант старта: «расскажи в двух словах, что было в этой сцене» (пересказ). Владелец по-прежнему говорит первым.
- *Опора.* Lyster и Saito (2010): prompts в классе дают больше, чем recasts, у взрослых разница меньше.\[36\]\[37\] Метаанализы диалоговых систем показывают, что разговорная практика с ИИ помогает (g ≈ 0.6–0.75 по строгим сравнениям).\[38\]\[39\] Надёжность: средняя.
- *Правила.* Проходит, если переспрос звучит как живой собеседник, а не как учитель.
- *Риск.* Gemma E4B может переспрашивать без нужды. В промпте должно быть «только если смысл действительно неясен».

**9. Kokoro: заранее озвучивать выражения пула на процессоре.** Цена: S (после интеграции Kokoro).
- *Суть.* Генерировать звук для выражений пула в фоне, когда видео не играет, и хранить в файлах. Тогда «▶ послушать» срабатывает мгновенно. Запускать на CPU, чтобы не отнимать видеопамять у Whisper и Gemma.
- *Опора.* Замеры на процессоре расходятся очень сильно: на Apple M3 Pro около 0.16 от реального времени; в сравнительном тесте в среднем 0.64; на ноутбучном i7-12700H медленнее реального времени (1.6–2.3).\[40\]\[41\]\[42\] Под Windows известна проблема: GPU-провайдер onnxruntime молча не загружается без ручного добавления путей к DLL.\[40\] Надёжность: средняя (блоги и issue).
- *Правила.* Проходит.
- *Риск.* Медленный CPU. Поэтому только фоновая генерация и кэш, без синтеза «на лету» во время просмотра.

**10. Профиль лексики ролика (только в панели).** Цена: S–M.
- *Суть.* По транскрипту Whisper считать долю слов вне примерно 3000 самых частых (по wordfreq) и показывать в панели одним числом, например «редких слов: 4%». Оценкой уровня это не является. Те же частоты нужны пункту 3 для отбора слов.
- *Опора.* Webb и Rodgers (2009): 3000 самых частых семейств слов плюс имена собственные покрывают 95.45% речи в 88 телепрограммах; для 98% нужно 5000–9000 семейств в зависимости от жанра.\[43\]\[44\] Узкий просмотр (Rodgers и Webb, 2011): в связанных сериях на 11% меньше разных семейств слов, чем в случайных.\[45\] Надёжность: сильная для ТВ, для YouTube прямых данных нет.
- *Правила.* Проходит как сухое число. Нельзя превращать его в «подходит / не подходит тебе».
- *Риск.* Склонность к «оцениванию». Показывать только в панели, не поверх видео.

**11. Слова, в которых Whisper не уверен, — приглушённым цветом.** Цена: S.
- *Суть.* Слова с низкой вероятностью (word probability) показывать чуть приглушённо. Владелец сразу видит «тут может быть ошибка распознавания», а пункт разбора «похоже на ошибку распознавания» опирается на хранимые числа без вызова модели (это уже есть в очереди).
- *Опора.* Те же параметры Whisper; связь ошибок распознавания с трудностями на слух показана у Mirzaei и соавт. Надёжность: средняя.
- *Правила.* Проходит (одна галка).
- *Риск.* Визуальный шум. Порог подобрать так, чтобы приглушалось не больше примерно 1 слова на 3 реплики.

**12. Обратные субтитры: метка по клику и здесь.** Цена: S.
- *Суть.* Не развивать режим дальше, но разрешить клик по слову в английском переводе русского ролика: метка плюс словарь, как в обычных субтитрах.
- *Опора.* Обратные субтитры (русская речь плюс английский текст) в ряде работ дают прирост лексики, особенно у менее продвинутых учащихся: Danan, d'Ydewalle, обзор 2022 года, исследование 2024 года в Journal of Education and Learning.\[46\]\[47\] Но работы старые и небольшие, а в тайском исследовании 2024 года этот режим уступил английским субтитрам к английской речи.\[48\] Надёжность: слабая–средняя. Главный риск для владельца — учить «машинный английский» от Gemma E4B.
- *Правила.* Проходит.
- *Риск.* Ошибки перевода попадут в пул. Помечать такие метки источником «перевод».

### Что из сделанного данные подтверждают, а что стоит подправить

| Решение | Вердикт | Почему |
|---|---|---|
| Свои субтитры на английском, русский только по Alt+T | Подтверждено (сильно) | Montero Perez 2013, Kurokawa 2025, Mitterer и McQueen 2009\[1\]\[2\]\[4\]\[49\] |
| Подчёркивание выражений пула | Оставить, ограничить до 1–2 на реплику | Puimège 2023 «за»; репликация 2024 — эффект скромный, у слабых мешает пониманию\[35\] |
| Выбывание из пула «после нескольких встреч» | Поднять порог до ~10 встреч в ≥3 разных дня | Webb 2007; Uchihara 2019 (разнесённость)\[11\]\[12\] |
| Повторы через 7 дней | Оставить, но не обосновывать лексикой | Повторный просмотр в метаанализе 2025 года не добавил лексики; ценность — слух и проверка понимания\[2\] |
| 0–2 recast-правки за реплику | Подтверждено для взрослых; добавить редкий переспрос | Lyster и Saito 2010 |
| Порог 95–98% | Уточнить | Для ТВ 95% ≈ 3000 семейств, и Webb и Rodgers считают, что этого может хватать; 98% требует 5000–9000\[43\]\[44\] |
| «Контрольная сцена» — один и тот же отрывок | Изменить | Повтор одного отрывка меряет память; у Mirzaei перенос мерили на новом отрывке без субтитров. Лучше: тот же источник, новый 3-минутный кусок; старый — по желанию как «якорь» |
| Часы как главная метрика | Оставить как журнал, но не как меру уровня | Цифры Dreaming Spanish (50/150/300/600/1000/1500 ч) — оценка самой компании для англоязычных, изучающих испанский\[50\]\[51\] |

**Поправки к ссылкам и цифрам в принципах дорожной карты:**
- «Порядка десяти встреч» (Webb): точнее — «при ~10 встречах возможен заметный прирост; для полного знания слова нужно больше» (Webb 2007, Applied Linguistics). Средний эффект числа встреч — r = .34 (Uchihara и соавт. 2019).\[12\]\[52\]
- Montero Perez и соавт. 2013 — верно, но эффект по лексике (g = 0.87) построен всего на 10 исследованиях. Актуальная оценка — g = 0.56 по 49 исследованиям (Kurokawa и соавт. 2025).\[2\]
- 95–98% (Nation): для телевизора и кино надёжнее ссылаться на Webb и Rodgers (2009); там 95% достигается при ~3000 семейств слов плюс имена собственные.\[53\] 98% как «комфортный» порог относится в первую очередь к чтению.
- Recasts «по Lyster и Ranta»: Lyster и Ranta (1997) описывают типы правки и реакцию учеников (recasts — самый частый тип правки у учителя, но реже всего ведут к самоисправлению). Об эффективности лучше ссылаться на метаанализ Lyster и Saito (2010).\[54\]\[55\]
- DeKeyser и Norris и Ortega: оговорку «доля осознанной работы ускоряет» данные поддерживают (явное d = 1.13 против неявного d = 0.54, Norris и Ortega 2000).\[16\] Но это короткие лабораторные и классные замеры грамматики, а не годы просмотра. Часто цитируемый общий эффект обучения d ≈ 0.96 первоисточником я не подтвердил.\[56\]
- Subtitles (Montero Perez и др.) — верно. Стоит добавить Mitterer и McQueen (2009) как прямое обоснование «русский только по запросу».\[4\]\[57\]

### Как учиться (привычки без кода, только то, что уточняют данные)

- **Субтитры убирать по источнику, а не по времени.** Новый голос, акцент или канал — английские субтитры на первые серии: по Mitterer и McQueen привыкание к акценту идёт быстрее с текстом на том же языке.\[4\]\[5\] Привычный голос — частичные субтитры или без субтитров.
- **Узко, а не широко.** Сериал или канал подряд (Rodgers и Webb 2011: меньше новых слов, больше повторов тех же).\[45\] Для полуфона выбирать знакомых авторов, где покрытие выше и нить держится без внимания.
- **Полуфон честно.** Прямых данных о пользе невнимательного слушания для изучения языка я не нашёл. Теоретически усваивается замеченное (Schmidt), а для привыкания к звучанию нужен текст или знакомые слова (Mitterer и McQueen). Поэтому 70–80 часов полуфона — хороший фон для привычки и звучания, но не главный источник новых слов. Новые слова дают внимательные отрезки.
- **Речь — коротко, но регулярно.** Метаанализы показывают пользу разговорной практики с ИИ уже на коротких курсах.\[39\] Ориентир — 10–15 минут голосом в 💬 несколько раз в неделю, стартуя с пересказа сцены. Рецепт Dreaming Spanish «молчать 600–1000 часов» к владельцу не относится: он давно за этой точкой по пониманию.\[58\]\[59\]
- **Выбор материала.** Интерес важнее «правильного уровня». Если ролик идёт с трудом при субтитрах, это нормальный повод бросить (правило 7). Число редких слов из пункта 10 — подсказка, а не фильтр.
- Общие принципы удержания привычки — снижение трения (ноль действий на старт, одна клавиша), автономия и выбор (теория самодетерминации), привязка к уже существующей привычке (YouTube), — в проекте уже заложены. Эту часть исполнитель исследует сам в закрытый файл.

### Чего не делать

- **Субтитры «только ключевые слова».** Не лучше пустого экрана для понимания и раздражают (Montero Perez и соавт. 2014).\[6\] Если сокращать текст, то только синхронно и по трудности (пункт 3).
- **Автопаузы, автоповторы, режимы «повторить N раз до показа текста»** (есть в asbplayer).\[60\]\[61\] Владелец сознательно отказался, а повторный просмотр в метаанализе 2025 года лексике не помог.\[2\]
- **Генерация «сжатого аудио» (condensed audio) для полуфона.** Популярно в сообществе Refold, но это L по цене (нарезка, хранение, плеер), а данных о пользе нет.\[62\]
- **Классификатор уровня CEFR по English Vocabulary Profile / Oxford 3000–5000.** Лицензии этих списков я не проверил, а оценка уровня противоречит отклонённым решениям. Для офлайн-частот достаточно wordfreq плюс NGSL (2809 слов) и NGSL-Spoken (721 слово, до 90% покрытия неподготовленной устной речи), обе под CC BY-SA 4.0. При распространении производных списков нужно указать авторов и сохранить лицензию.\[63\]\[64\]\[65\]
- **Обход PO-token.** Устойчивого и допустимого способа надёжнее получать текст YouTube я не нашёл. Собственный транскрипт Whisper и так основной источник; текст YouTube оставить как необязательную сверку.
- **Озвучка на лету во время просмотра.** На слабом CPU Kokoro бывает медленнее реального времени.\[40\]\[66\]

### Открытые вопросы (решает владелец)

1. Какой режим отказа от текста приятнее: частичные синхронные слова (пункт 3) или размытие всей строки до клавиши? Можно сделать оба, но по умолчанию один.
2. Показывать ли «долю часов без субтитров» вообще, или даже такая сухая строка ощущается как давление?
3. Хранить ли аудиокуски меток (пункт 4) и сколько — например, последние 200 или только за 30 дней?
4. «Контрольная сцена»: новый отрывок из того же источника каждый месяц или одна и та же сцена как ориентир?
5. Нужен ли в разговоре переспрос (пункт 8), или любая форма правки сверх перефраза уже воспринимается как «урок»?

## Caveats

- Бюджет поиска был ограничен. Часть цифр взята из вторичных источников и так и помечена: параметры BBC (пересказы руководства, а не сам документ), замеры скорости Kokoro (блоги и issue), значения параметров faster-whisper (разборы и вики, а не сам README). Перед кодом исполнителю стоит сверить параметры Whisper с актуальной документацией faster-whisper.
- Исследования субтитров почти все короткие (один–несколько роликов, тесты сразу после просмотра) и проведены на студентах. Перенос на 70–80 часов YouTube в неделю у одного взрослого — экстраполяция.
- Метаанализы ИИ-собеседников сильно неоднородны и включают много замеров «до/после» без контроля, которые завышают эффект.\[38\] Опираться стоит на нижние оценки (g ≈ 0.6–0.75).
- Данных о пользе полуфонового слушания, о «задержанном» показе строки после реплики и о лучшей длительности показа субтитров именно для изучающих язык я не нашёл. Соответствующие пункты — инженерные допущения.
- Лицензии English Vocabulary Profile, Oxford 3000/5000 и CEFR-J, а также офлайн-списки фразовых глаголов и идиом не проверены; их использование отложено до проверки.

## Источники

1. [Captioned video for L2 listening and vocabulary learning: A meta-analysis - ScienceDirect](https://www.sciencedirect.com/science/article/abs/pii/S0346251X13001012)
2. <https://takumiuchihara.weebly.com/uploads/1/2/3/7/123756989/kurokawa_et_al.__2024_.pdf>
3. [Foreign subtitles can help comprehension of a second language in a regional accent](https://www.bps.org.uk/research-digest/foreign-subtitles-can-help-comprehension-second-language-regional-accent)
4. [Foreign subtitles improve speech perception](https://www.mpg.de/593363/pressRelease20091110)
5. [Foreign Subtitles Improve Speech Perception](https://www.sciencedaily.com/releases/2009/11/091110202847.htm)
6. [Is less more? Effectiveness and perceived usefulness of keyword and full captioned video for L2 listening comprehension\*](https://www.cambridge.org/core/journals/recall/article/abs/is-less-more-effectiveness-and-perceived-usefulness-of-keyword-and-full-captioned-video-for-l2-listening-comprehension/9AD29F86C1752148FDBB500921922223)
7. [ERIC - ED565148 - Partial and Synchronized Captioning: A New Tool for Second Language Listening Development, Research-publishing.net, 2014-Aug](https://eric.ed.gov/?id=ED565148)
8. [One size fits all? In search of the desirable caption display for L2 learners with different caption reliance in listening comprehension](https://www.researchgate.net/publication/331821007_One_size_fits_all_In_search_of_the_desirable_caption_display_for_L2_learners_with_different_caption_reliance_in_listening_comprehension)
9. [Maribel MONTERO-PEREZ](https://www.researchgate.net/profile/Maribel-Montero-Perez)
10. [(PDF) Promoting L2 acquisition of multiword units through textually enhanced audiovisual input: An eye-tracking study](https://www.researchgate.net/publication/354543721_Promoting_L2_acquisition_of_multiword_units_through_textually_enhanced_audiovisual_input_An_eye-tracking_study)
11. [The Effects of Repetition on Incidental Vocabulary Learning: A Meta‐Analysis of Correlational Studies - Uchihara - 2019 - Language Learning - Wiley Online Library](https://onlinelibrary.wiley.com/doi/abs/10.1111/lang.12343)
12. [Effects of Repetition on Vocabulary Knowledge](https://academic.oup.com/applij/article-abstract/28/1/46/174744)
13. [Article](https://escholarship.mcgill.ca/concern/articles/6682x769r)
14. [Oral Corrective Feedback in SLA Meta-Analysis](https://www.scribd.com/document/878074641/Lyster-ORALFEEDBACKCLASSROOM-2010)
15. [Oral Corrective Feedback as a Pedagogical Strategy - Lyster - Major Reference Works - Wiley Online Library](https://onlinelibrary.wiley.com/doi/10.1002/9781405198431.wbeal1028.pub3)
16. [Effectiveness of L2 Instruction a Research Synthesis and Quantitative Meta‐Analysis - Norris](https://www.scribd.com/document/851881495/Effectiveness-of-L2-Instruction-a-Research-Synthesis-and-Quantitative-Meta-Analysis-Norris)
17. [Effectiveness of L2 Instruction: A Research Synthesis and Quantitative Meta‐analysis - Norris - 2000 - Language Learning - Wiley Online Library](https://onlinelibrary.wiley.com/doi/abs/10.1111/0023-8333.00136)
18. [Whisper Hallucination: Why It Writes "Thank You" and 5 Fixes](https://www.yaps.ai/blog/whisper-hallucination)
19. [Whisper Keeps Repeating Itself: How to Fix Hallucinated Lines and Phantom 'Thank You' Text](https://localaimaster.com/blog/whisper-hallucination-fix)
20. [Transcribe: stop Whisper hallucinating in silence (VAD, decode options, post-filter) · Issue #521 · calebn/sharecut-studio · GitHub](https://github.com/calebn/sharecut-studio/issues/521)
21. [Adaptive Listening Difficulty Detection for L2 Learners ...](https://www.isca-archive.org/interspeech_2021/mirzaei21_interspeech.pdf)
22. [ASR Technology to Empower Partial and Synchronized Caption](https://www.isca-archive.org/slate_2015/mirzaei15_slate.pdf)
23. [Why Whisper Hallucinates on Silence — and the 3-Line Fix — Tech Blogs by Teqners](https://blog.teqners.com/blog/whisper-hallucination-fix)
24. [Subtitle Reading Speed: What Netflix, BBC and WCAG Require](https://pepys.co/blog/subtitle-reading-speed-standards)
25. [Netflix Timed Text Style Guide Check — 4 figures, one file](https://subtitlematrix.com/en/check-subtitles-against-netflix-timed-text-style-guide/)
26. [English (US) Timed Text Style Guide](https://studiopartner.netflix.net/studio/us-english-timed-text-style-guide)
27. [Settings](https://docs.asbplayer.dev/docs/reference/settings/)
28. [Partial and synchronized captioning: A new tool for second ...](https://files.eric.ed.gov/fulltext/ED565148.pdf)
29. [(PDF) Partial and synchronized captioning: A new tool for second language listening development](https://www.researchgate.net/publication/278030465_Partial_and_synchronized_captioning_A_new_tool_for_second_language_listening_development)
30. [llama.cpp/examples/server/README.md at main · osllmai/llama.cpp · GitHub](https://github.com/osllmai/llama.cpp/blob/main/examples/server/README.md)
31. [llama.cpp/tools/server/README.md at master · ggml-org/llama.cpp · GitHub](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)
32. [llama.cpp/tools/server/README.md at main · crc-org/llama.cpp · GitHub](https://github.com/crc-org/llama.cpp/blob/main/tools/server/README.md)
33. [llama.cpp/examples/server/README.md at master · ljppro/llama.cpp · GitHub](https://github.com/ljppro/llama.cpp/blob/master/examples/server/README.md)
34. [llama.cpp: tools/server/README.md](https://fossies.org/linux/llama.cpp/tools/server/README.md)
35. [The effects of enhancing L2 multiword items in captions: An approximate replication of Majuddin, Siyanova-Chanturia, and Boers (2021)](https://www.cambridge.org/core/journals/language-teaching/article/effects-of-enhancing-l2-multiword-items-in-captions-an-approximate-replication-of-majuddin-siyanovachanturia-and-boers-2021/E43F4584705E6C57ED11AAF6FC4AFB45)
36. [(PDF) Oral Feedback in Classroom SLA: A Meta-Analysis](https://www.researchgate.net/publication/234580927_Oral_Feedback_in_Classroom_SLA_A_Meta-Analysis)
37. [Types of corrective feedback: the six types](https://grammardots.com/en/blog/types-of-corrective-feedback)
38. [Beyond AI alone: a three-level meta-analysis of AI-supported L2 speaking development](https://link.springer.com/article/10.1007/s11423-026-10747-3)
39. [(PDF) Dialogue-based computer-assisted language learning systems for second language speaking development: A three-level meta-analysis](https://www.researchgate.net/publication/393672536_Dialogue-based_computer-assisted_language_learning_systems_for_second_language_speaking_development_A_three-level_meta-analysis)
40. [The Kokoro voice runs on the CPU only, slower than real time on a laptop with an NVIDIA GPU · Issue #60 · NerdoBaggins/agent-orb · GitHub](https://github.com/NerdoBaggins/agent-orb/issues/60)
41. [Kokoro TTS Review: Hands-On With the 82M Open-Source Voice Model — VisionStory](https://www.visionstory.ai/open-source/kokoro-tts)
42. [Kokoro 82M vs Supertonic 3 vs Inflect-Nano-v1 vs Pocket TTS: A Real CPU TTS Benchmark](https://heyneo.com/blog/kokoro-supertonic-inflect-nano-pocket-tts-cpu-benchmark)
43. [© Servicio de Publicaciones. Universidad de Murcia. All rights reserved.](https://files.eric.ed.gov/fulltext/EJ952955.pdf)
44. [How many words do you need to watch Netflix without subtitles?](https://streal.app/blog/how-many-words-to-understand-netflix)
45. [(PDF) Narrow Viewing: The Vocabulary in Related Television Programs](https://www.academia.edu/1237715/Narrow_Viewing_The_Vocabulary_in_Related_Television_Programs)
46. [Journal of Education and Learning; Vol. 13, No. 6; 2024](https://files.eric.ed.gov/fulltext/EJ1457125.pdf)
47. [(PDF) Reversed Subtitling: The Most Frequent Multiword Expressions in English-Subtitled Mandarin Dramas](https://www.researchgate.net/publication/390419252_Reversed_Subtitling_The_Most_Frequent_Multiword_Expressions_in_English-Subtitled_Mandarin_Dramas)
48. [The Impact of Subtitling Modalities in Streaming Drama Series ...](https://so05.tci-thaijo.org/index.php/thaitesoljournal/article/download/281493/188851/1252863)
49. [Watching Subtitled Films Can Help Learning Foreign Languages](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0158409)
50. [Dreaming Spanish Roadmap: Hours per Level, Explained](https://blog.langtrack.app/posts/dreaming-spanish-roadmap-hours-explained/)
51. [78% found this document useful (9 votes)](https://www.scribd.com/document/439781779/Language-Learning-Roadmap)
52. [ERIC - EJ1224114 - The Effects of Repetition on Incidental Vocabulary Learning: A Meta-Analysis of Correlational Studies, Language Learning, 2019-Sep](https://eric.ed.gov/?id=EJ1224114)
53. [Vocabulary Demands of Television Programs](https://www.researchgate.net/publication/229771382_Vocabulary_Demands_of_Television_Programs)
54. [1 Interactional Feedback as Instructional Input:](https://pdf.core.ac.uk/corefilesystem/pdf/118/195314535.pdf?se=2026-10-27T13%3A11%3A08Z&sp=r&sv=2026-10-06&sr=b&rscd=inline%3B+filename%3D%22195314535.pdf%22&rsct=application%2Fpdf&sig=nk7Opw3Mjvvk4%2B6QOnlUqUJiYQn5OQCYuW%2B2dZFoIhc%3D)
55. [Oral-corrective-feedback-in-second-language-classrooms. ...](https://www.researchgate.net/profile/Kazuya-Saito/publication/259427636_Oral_corrective_feedback_in_second_language_classrooms/links/557db69908aec87640dc60ed/Oral-corrective-feedback-in-second-language-classrooms.pdf)
56. [Teachers College, Columbia University Working Papers in TESOL & Applied](https://academiccommons.columbia.edu/doi/10.7916/D8CN7FNJ/download)
57. [Foreign Subtitles Help but Native-Language Subtitles Harm Foreign Speech Perception](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC2775720/)
58. [Dreaming Spanish Roadmap: 7 Levels, 0–1,500 Hours](https://lingokeep.com/blog/dreaming-spanish-roadmap)
59. [Dreaming Spanish Review: What 1,000 Hours Really Gets You](https://www.spanish-fluency-club.com/blog/dreaming-spanish-review)
60. [GitHub - asbplayer/asbplayer: Browser-based media player and Chrome extension for subtitle sentence mining · GitHub](https://github.com/asbplayer/asbplayer)
61. [Recipes](https://docs.asbplayer.dev/docs/guides/recipes/)
62. [Condensed Audio Generation · Issue #1176 · asbplayer/asbplayer · GitHub](https://github.com/asbplayer/asbplayer/issues/1176)
63. [NGSL-Spoken — New General Service List Project](https://www.newgeneralservicelist.com/ngsl-spoken)
64. [New General Service List English Words - AnkiWeb](https://ankiweb.net/shared/info/689558637)
65. [What Are the NGSL and NAWL? Free Word Lists for English Learners](https://www.studyx.app/devlog/ngsl-nawl-word-lists)
66. [From 14 seconds to 1.5: fast neural voices in the browser with onnxruntime-web · Rok Retar](https://www.retar.app/blog/neural-tts-browser-onnxruntime-web)
