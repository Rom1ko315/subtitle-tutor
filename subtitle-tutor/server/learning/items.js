'use strict';
// Item bank for the "let's get to know each other" placement test.
// Instructions are in the learner's native language; content is in the target language.
// type: listening (audio + comprehension question), vocabulary (meaning in context, or type the word),
//       grammar (choose the correct form / find the mistake). level: CEFR number (A1=1 ... C2=6).
// theme matches the interests chosen at the start; "everyday" fits anyone.
// listening.voice/rate give different accents and speeds; fact = a short bonus phrase shown sometimes.

const INTERESTS = {
  ru: [
    { id: 'series', label: 'Сериалы и кино' },
    { id: 'games', label: 'Игры' },
    { id: 'sport', label: 'Спорт' },
    { id: 'science', label: 'Наука и технологии' },
    { id: 'music', label: 'Музыка' },
    { id: 'travel', label: 'Путешествия' },
    { id: 'everyday', label: 'Всё понемногу' },
  ],
  en: [
    { id: 'series', label: 'TV series & movies' },
    { id: 'games', label: 'Games' },
    { id: 'sport', label: 'Sport' },
    { id: 'science', label: 'Science & tech' },
    { id: 'music', label: 'Music' },
    { id: 'travel', label: 'Travel' },
    { id: 'everyday', label: 'A bit of everything' },
  ],
};

const RATE = { 1: -20, 2: -10, 3: 0, 4: 5, 5: 10, 6: 15 };

// ---------------------------------------------------------------- English (for Russian speakers)
const EN = [
  // ---- listening
  { id: 'en-l1a', type: 'listening', level: 1, theme: 'everyday', voice: 'en-US-JennyNeural',
    audio: 'Hi, I am Anna. I am from Canada. I like coffee and cats.',
    question: 'Откуда Анна?', options: ['Из Канады', 'Из Англии', 'Из Австралии'], answer: 0 },
  { id: 'en-l1b', type: 'listening', level: 1, theme: 'sport', voice: 'en-GB-RyanNeural',
    audio: 'I play football on Saturday. My team is red.',
    question: 'Когда он играет в футбол?', options: ['В субботу', 'В воскресенье', 'Каждый день'], answer: 0 },
  { id: 'en-l2a', type: 'listening', level: 2, theme: 'series', voice: 'en-US-GuyNeural',
    audio: "Let's watch a movie tonight. Not a horror film, please — something funny.",
    question: 'Какой фильм он хочет посмотреть?', options: ['Комедию', 'Ужастик', 'Документальный'], answer: 0 },
  { id: 'en-l2b', type: 'listening', level: 2, theme: 'travel', voice: 'en-AU-NatashaNeural',
    audio: 'The train to the airport leaves at half past nine, so we need to leave the hotel at nine.',
    question: 'Во сколько уходит поезд?', options: ['В 9:30', 'В 9:00', 'В 9:15'], answer: 0,
    fact: 'Half past nine = 9:30. А «quarter to nine» — это 8:45.' },
  { id: 'en-l3a', type: 'listening', level: 3, theme: 'games', voice: 'en-GB-SoniaNeural',
    audio: "I've been stuck on this level for ages. Every time I get close to the boss, I run out of health potions.",
    question: 'В чём проблема игрока?', options: ['У него заканчиваются зелья здоровья', 'Он не может найти босса', 'Игра постоянно вылетает'], answer: 0,
    fact: '«Stuck on a level» — застрять на уровне. «For ages» — целую вечность.' },
  { id: 'en-l3b', type: 'listening', level: 3, theme: 'science', voice: 'en-US-JennyNeural',
    audio: 'Scientists say the new battery charges in five minutes, but it will take a few years before it appears in phones.',
    question: 'Когда батарея появится в телефонах?', options: ['Через несколько лет', 'Уже сейчас', 'Через пять минут'], answer: 0 },
  { id: 'en-l4a', type: 'listening', level: 4, theme: 'series', voice: 'en-IE-ConnorNeural',
    audio: "Honestly, the first season dragged a bit, but once they introduced the brother, I couldn't stop watching.",
    question: 'Что он думает о сериале?', options: ['Начало затянуто, потом стало очень интересно', 'Первый сезон лучший', 'Брат — самый скучный персонаж'], answer: 0,
    fact: '«It dragged» — тянулось, было затянуто.' },
  { id: 'en-l4b', type: 'listening', level: 4, theme: 'music', voice: 'en-AU-NatashaNeural',
    audio: "The gig was supposed to start at eight, but the band didn't turn up until ten, and half the crowd had already left.",
    question: 'Что произошло на концерте?', options: ['Группа опоздала на два часа', 'Концерт отменили', 'Зрителей не пустили'], answer: 0,
    fact: '«Gig» — концерт (разговорное). «Turn up» — появиться, прийти.' },
  { id: 'en-l5a', type: 'listening', level: 5, theme: 'sport', voice: 'en-GB-RyanNeural',
    audio: "Had the referee not been so quick to blow the whistle, they'd have scored and the whole season might have panned out differently.",
    question: 'Что хотел сказать говорящий?', options: ['Судья помешал забить гол, и это могло изменить сезон', 'Команда забила благодаря судье', 'Сезон закончился удачно'], answer: 0 },
  { id: 'en-l5b', type: 'listening', level: 5, theme: 'science', voice: 'en-US-GuyNeural',
    audio: "The findings are intriguing, but the sample was tiny, so I'd take the headline with a pinch of salt until someone replicates it.",
    question: 'Как говорящий относится к исследованию?', options: ['Скептически: выборка слишком мала', 'С восторгом: это прорыв', 'Считает его подделкой'], answer: 0,
    fact: '«Take something with a pinch of salt» — относиться с долей скептицизма.' },
  { id: 'en-l6a', type: 'listening', level: 6, theme: 'series', voice: 'en-GB-SoniaNeural',
    audio: "It's not that the finale was bad per se — it just felt like the writers were tying up loose ends for the sake of it rather than letting the characters breathe.",
    question: 'В чём её претензия к финалу?', options: ['Сценаристы закрывали сюжетные линии формально, в ущерб персонажам', 'Финал оставил слишком много загадок', 'Актёры играли плохо'], answer: 0 },
  { id: 'en-l6b', type: 'listening', level: 6, theme: 'travel', voice: 'en-IE-ConnorNeural',
    audio: "We were told the ferry was a dead cert, but what with the gale warnings, it was touch and go whether we'd make the crossing at all.",
    question: 'Что было с паромом?', options: ['Из-за штормового предупреждения было неясно, поплывут ли они вообще', 'Паром ушёл без них', 'Переправа прошла спокойно'], answer: 0,
    fact: '«Touch and go» — неизвестно, получится или нет.' },

  // ---- vocabulary
  { id: 'en-v1a', type: 'vocabulary', level: 1, theme: 'everyday', format: 'choice',
    sentence: 'I am **hungry**. Let’s eat!', question: 'Что значит «hungry»?', options: ['Голодный', 'Усталый', 'Счастливый'], answer: 0 },
  { id: 'en-v1b', type: 'vocabulary', level: 1, theme: 'music', format: 'type',
    sentence: 'I listen to m____ every day: rock, pop, jazz.', question: 'Впиши слово (музыка)', accept: ['music'] },
  { id: 'en-v2a', type: 'vocabulary', level: 2, theme: 'travel', format: 'choice',
    sentence: 'We **booked** a room near the beach.', question: 'Что значит «booked»?', options: ['Забронировали', 'Убрали', 'Нашли случайно'], answer: 0 },
  { id: 'en-v2b', type: 'vocabulary', level: 2, theme: 'games', format: 'type',
    sentence: 'You lost all your lives. Game o___!', question: 'Впиши слово, которое пишут в конце игры', accept: ['over'] },
  { id: 'en-v3a', type: 'vocabulary', level: 3, theme: 'series', format: 'choice',
    sentence: 'The ending was so **predictable** — I guessed it in the first episode.', question: 'Что значит «predictable»?', options: ['Предсказуемый', 'Неожиданный', 'Грустный'], answer: 0 },
  { id: 'en-v3b', type: 'vocabulary', level: 3, theme: 'sport', format: 'choice',
    sentence: 'He finally **gave up** smoking to improve his running.', question: 'Что значит «gave up»?', options: ['Бросил', 'Начал', 'Сократил'], answer: 0 },
  { id: 'en-v4a', type: 'vocabulary', level: 4, theme: 'science', format: 'choice',
    sentence: 'The results were **inconclusive**, so they ran the experiment again.', question: 'Что значит «inconclusive»?', options: ['Не дающие однозначного вывода', 'Отличные', 'Опасные'], answer: 0 },
  { id: 'en-v4b', type: 'vocabulary', level: 4, theme: 'games', format: 'choice',
    sentence: 'The update was meant to fix bugs, but it made things **worse** and players were **furious**.', question: 'Что значит «furious»?', options: ['В ярости', 'В восторге', 'Растеряны'], answer: 0 },
  { id: 'en-v5a', type: 'vocabulary', level: 5, theme: 'series', format: 'choice',
    sentence: "The villain is so **menacing** that you hold your breath whenever he's on screen.", question: 'Что значит «menacing»?', options: ['Угрожающий, зловещий', 'Нелепый', 'Обаятельный'], answer: 0 },
  { id: 'en-v5b', type: 'vocabulary', level: 5, theme: 'music', format: 'choice',
    sentence: 'Her second album was a **lukewarm** success compared to the debut.', question: 'Что значит «lukewarm» здесь?', options: ['Умеренный, без восторга', 'Оглушительный', 'Провальный'], answer: 0 },
  { id: 'en-v6a', type: 'vocabulary', level: 6, theme: 'science', format: 'choice',
    sentence: 'The theory was once **ubiquitous** in textbooks, yet it has since been largely debunked.', question: 'Что значит «ubiquitous»?', options: ['Повсеместный', 'Спорный', 'Устаревший'], answer: 0 },
  { id: 'en-v6b', type: 'vocabulary', level: 6, theme: 'travel', format: 'choice',
    sentence: 'After a week of **meandering** through the hills, we reached the coast.', question: 'Что значит «meandering»?', options: ['Неспешно блуждать, петлять', 'Мчаться', 'Карабкаться'], answer: 0 },

  // ---- grammar
  { id: 'en-g1a', type: 'grammar', level: 1, theme: 'everyday', format: 'choice',
    sentence: 'She ___ a student.', question: 'Выбери правильный вариант', options: ['is', 'are', 'am'], answer: 0 },
  { id: 'en-g1b', type: 'grammar', level: 1, theme: 'games', format: 'choice',
    sentence: 'I ___ games every evening.', question: 'Выбери правильный вариант', options: ['play', 'plays', 'playing'], answer: 0 },
  { id: 'en-g2a', type: 'grammar', level: 2, theme: 'series', format: 'choice',
    sentence: 'Yesterday we ___ three episodes in a row.', question: 'Выбери правильный вариант', options: ['watched', 'watch', 'have watched'], answer: 0 },
  { id: 'en-g2b', type: 'grammar', level: 2, theme: 'travel', format: 'error',
    sentence: 'There is many people at the airport today.', question: 'Где ошибка?', options: ['is → are', 'many → much', 'at → in'], answer: 0 },
  { id: 'en-g3a', type: 'grammar', level: 3, theme: 'sport', format: 'choice',
    sentence: "I ___ tennis since I was ten.", question: 'Выбери правильный вариант', options: ['have played', 'play', 'am playing'], answer: 0 },
  { id: 'en-g3b', type: 'grammar', level: 3, theme: 'music', format: 'error',
    sentence: 'If I will have time, I will go to the concert.', question: 'Где ошибка?', options: ['will have → have', 'will go → go', 'to the → at the'], answer: 0 },
  { id: 'en-g4a', type: 'grammar', level: 4, theme: 'science', format: 'choice',
    sentence: 'If they ___ the data earlier, they would have noticed the error.', question: 'Выбери правильный вариант', options: ['had checked', 'checked', 'would check'], answer: 0 },
  { id: 'en-g4b', type: 'grammar', level: 4, theme: 'series', format: 'error',
    sentence: 'The show, that was filmed in Iceland, won three awards.', question: 'Где ошибка?', options: ['that → which', 'was filmed → filmed', 'won → has won'], answer: 0 },
  { id: 'en-g5a', type: 'grammar', level: 5, theme: 'games', format: 'choice',
    sentence: 'Not only ___ the release, they also raised the price.', question: 'Выбери правильный вариант', options: ['did they delay', 'they delayed', 'they did delay'], answer: 0 },
  { id: 'en-g5b', type: 'grammar', level: 5, theme: 'travel', format: 'error',
    sentence: "I'd rather you don't tell anyone about the trip yet.", question: 'Где ошибка?', options: ["don't tell → didn't tell", "I'd rather → I'd better", 'yet → already'], answer: 0 },
  { id: 'en-g6a', type: 'grammar', level: 6, theme: 'science', format: 'choice',
    sentence: 'Were the hypothesis ___ correct, the implications would be enormous.', question: 'Выбери правильный вариант', options: ['to prove', 'proving', 'proved'], answer: 0 },
  { id: 'en-g6b', type: 'grammar', level: 6, theme: 'music', format: 'error',
    sentence: 'Hardly had the band started playing than the power went out.', question: 'Где ошибка?', options: ['than → when', 'had → did', 'went out → was going out'], answer: 0 },
];

// ---------------------------------------------------------------- Russian (for English speakers)
const RU = [
  { id: 'ru-l1', type: 'listening', level: 1, theme: 'everyday', voice: 'ru-RU-SvetlanaNeural',
    audio: 'Привет! Меня зовут Олег. Я живу в Москве.', question: 'Where does Oleg live?', options: ['In Moscow', 'In Kyiv', 'In Minsk'], answer: 0 },
  { id: 'ru-l2', type: 'listening', level: 2, theme: 'travel', voice: 'ru-RU-DmitryNeural',
    audio: 'Поезд в Петербург отправляется в восемь вечера с третьей платформы.', question: 'When does the train leave?', options: ['At 8 pm', 'At 3 pm', 'At 8 am'], answer: 0 },
  { id: 'ru-l3', type: 'listening', level: 3, theme: 'series', voice: 'ru-RU-SvetlanaNeural',
    audio: 'Я думала, что сериал будет скучным, но после второй серии не могла оторваться.', question: 'What did she think of the series?', options: ['She expected boredom but got hooked', 'She stopped after episode two', 'She found it boring'], answer: 0 },
  { id: 'ru-l4', type: 'listening', level: 4, theme: 'sport', voice: 'ru-RU-DmitryNeural',
    audio: 'Если бы вратарь не ошибся в последней минуте, мы бы вышли в финал.', question: 'Why did the team not reach the final?', options: ["The goalkeeper's mistake in the last minute", 'The referee', 'Injuries'], answer: 0 },
  { id: 'ru-l5', type: 'listening', level: 5, theme: 'science', voice: 'ru-RU-SvetlanaNeural',
    audio: 'Результаты, безусловно, любопытные, однако выборка настолько мала, что делать выводы пока рановато.', question: 'What is the speaker’s attitude?', options: ['Cautious: the sample is too small', 'Excited: a breakthrough', 'Dismissive: it is fake'], answer: 0 },
  { id: 'ru-l6', type: 'listening', level: 6, theme: 'series', voice: 'ru-RU-DmitryNeural',
    audio: 'Финал не то чтобы плох, просто сценаристы впопыхах закрывали сюжетные линии, а героям не дали толком раскрыться.', question: 'What is the complaint about the finale?', options: ['Rushed plot closure at the expense of characters', 'Too many open mysteries', 'Bad acting'], answer: 0 },
  { id: 'ru-v1', type: 'vocabulary', level: 1, theme: 'everyday', format: 'choice',
    sentence: 'Я очень **устал**.', question: 'What does «устал» mean?', options: ['tired', 'happy', 'hungry'], answer: 0 },
  { id: 'ru-v2', type: 'vocabulary', level: 2, theme: 'travel', format: 'choice',
    sentence: 'Мы **забронировали** номер у моря.', question: 'What does «забронировали» mean?', options: ['booked', 'cleaned', 'found'], answer: 0 },
  { id: 'ru-v3', type: 'vocabulary', level: 3, theme: 'series', format: 'choice',
    sentence: 'Концовка была такой **предсказуемой**!', question: 'What does «предсказуемой» mean?', options: ['predictable', 'sudden', 'sad'], answer: 0 },
  { id: 'ru-v4', type: 'vocabulary', level: 4, theme: 'games', format: 'choice',
    sentence: 'После обновления игроки были в **ярости**.', question: 'What does «в ярости» mean?', options: ['furious', 'delighted', 'confused'], answer: 0 },
  { id: 'ru-v5', type: 'vocabulary', level: 5, theme: 'music', format: 'choice',
    sentence: 'Второй альбом встретили довольно **прохладно**.', question: 'What does «прохладно» mean here?', options: ['without enthusiasm', 'with huge success', 'with anger'], answer: 0 },
  { id: 'ru-v6', type: 'vocabulary', level: 6, theme: 'science', format: 'choice',
    sentence: 'Эта теория была **повсеместной**, но её давно опровергли.', question: 'What does «повсеместной» mean?', options: ['ubiquitous', 'controversial', 'obsolete'], answer: 0 },
  { id: 'ru-g1', type: 'grammar', level: 1, theme: 'everyday', format: 'choice',
    sentence: 'Это ___ книга.', question: 'Choose the correct form', options: ['моя', 'мой', 'моё'], answer: 0 },
  { id: 'ru-g2', type: 'grammar', level: 2, theme: 'travel', format: 'choice',
    sentence: 'Завтра я поеду в ___.', question: 'Choose the correct form', options: ['Москву', 'Москва', 'Москве'], answer: 0 },
  { id: 'ru-g3', type: 'grammar', level: 3, theme: 'series', format: 'choice',
    sentence: 'Вчера я ___ весь сезон за один вечер.', question: 'Choose the correct form', options: ['посмотрел', 'смотрю', 'посмотрю'], answer: 0 },
  { id: 'ru-g4', type: 'grammar', level: 4, theme: 'sport', format: 'error',
    sentence: 'Если бы я знал, я пришёл бы раньше бы.', question: 'Where is the mistake?', options: ['the second «бы» is extra', '«знал» → «знаю»', '«раньше» → «рано»'], answer: 0 },
  { id: 'ru-g5', type: 'grammar', level: 5, theme: 'science', format: 'choice',
    sentence: 'Исследование, ___ в прошлом году, вызвало споры.', question: 'Choose the correct form', options: ['опубликованное', 'опубликовавшее', 'публикующее'], answer: 0 },
  { id: 'ru-g6', type: 'grammar', level: 6, theme: 'music', format: 'error',
    sentence: 'Едва группа начала играть, когда отключили свет.', question: 'Where is the mistake?', options: ['«когда» → «как»', '«начала» → «начинала»', '«отключили» → «отключился»'], answer: 0 },
];

const SPEAKING = {
  en: [
    { id: 'sp-1', level: 2, kind: 'about', prompt: 'Tell me a little about yourself: what do you do, and what do you like?', hint: 'Расскажи о себе по-английски: чем занимаешься, что любишь. Пара предложений — уже отлично.' },
    { id: 'sp-2', level: 3, kind: 'describe', prompt: 'Describe the last {theme} you really enjoyed. What happened, and why did you like it?', hint: 'Опиши по-английски, что тебе недавно понравилось и почему.' },
    { id: 'sp-3', level: 4, kind: 'opinion', prompt: 'Do you think people should watch films in the original language? Why or why not?', hint: 'Выскажи мнение по-английски: стоит ли смотреть фильмы в оригинале?' },
  ],
  ru: [
    { id: 'sp-1', level: 2, kind: 'about', prompt: 'Расскажите немного о себе: чем вы занимаетесь, что любите?', hint: 'Tell me about yourself in Russian — a couple of sentences is great.' },
    { id: 'sp-2', level: 3, kind: 'describe', prompt: 'Опишите {theme}, который вам недавно понравился. Что там было и почему понравилось?', hint: 'Describe something you enjoyed recently, in Russian.' },
    { id: 'sp-3', level: 4, kind: 'opinion', prompt: 'Как вы думаете, стоит ли смотреть фильмы в оригинале? Почему?', hint: 'Give your opinion in Russian.' },
  ],
};

const THEME_WORD = {
  en: { series: 'series or film', games: 'game', sport: 'match or sport event', science: 'science video or article', music: 'song or concert', travel: 'trip', everyday: 'film or video' },
  ru: { series: 'сериал или фильм', games: 'игру', sport: 'матч', science: 'научное видео', music: 'концерт или альбом', travel: 'поездку', everyday: 'фильм или видео' },
};

function bank(target) {
  const items = target === 'ru' ? RU : EN;
  return items.map((it) => (it.type === 'listening' ? { rate: RATE[it.level], ...it } : it));
}

module.exports = { bank, INTERESTS, SPEAKING, THEME_WORD };
