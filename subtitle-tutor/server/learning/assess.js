'use strict';
// Adaptive "let's get to know each other" placement test (and the short re-check).
// Every skill has a posterior over the CEFR scale (grid 1..6.5); each answer updates it with an IRT-style
// likelihood. Items are picked where the estimate is least certain, warm-up items are clearly easy, and
// the test stops as soon as the estimate is confident enough (or after 15 items, 8 for a re-check).
// The state lives in learning.db, so the test can be closed and continued later.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const cefr = require('./cefr');
const store = require('./db');
const { bank, INTERESTS, SPEAKING, THEME_WORD } = require('./items');
const { LOG_DIR } = require('../log');
const log = require('../log').logger('assess');

const GRID = [];
for (let x = 1; x <= 6.5001; x += 0.25) GRID.push(+x.toFixed(2));
const TYPES = ['listening', 'vocabulary', 'grammar'];
const SEC_PER_ITEM = 25;
const STAGES = { ru: ['Знакомство', 'Слушаем', 'Слова и фразы', 'Говорим', 'Итог'], en: ['Getting to know you', 'Listening', 'Words', 'Speaking', 'Summary'] };
const REACT = {
  ru: { ok: ['Понял', 'Отлично, идём дальше', 'Хорошо', 'Принято', 'Ага, записал', 'Спасибо, дальше'], dk: ['Ничего страшного, идём дальше', 'Это нормально — дальше будет другое', 'Хорошо, пропускаем'], speak: ['Спасибо, интересно!', 'Здорово, спасибо', 'Отлично, записал'] },
  en: { ok: ['Got it', 'Great, moving on', 'Okay', 'Noted', 'Thanks, next one'], dk: ['No problem, moving on', "That's fine — next one is different", 'Okay, skipping'], speak: ['Thanks, that was interesting!', 'Great, thank you', 'Nice, got it'] },
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// ---------------- anonymous drop-off log (where people quit) ----------------
function track(event, st, extra = {}) {
  const rec = { at: new Date().toISOString(), event, kind: st && st.kind, run: st && st.runId, step: st ? st.history.length : 0, ...extra };
  fs.appendFile(path.join(LOG_DIR, 'assessment.jsonl'), JSON.stringify(rec) + '\n', () => {});
}

// ---------------- posterior math ----------------
function normalPrior(mean, sd) {
  const p = GRID.map((x) => Math.exp(-((x - mean) ** 2) / (2 * sd * sd)));
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((v) => v / s);
}
function stats(post) {
  const mean = GRID.reduce((a, x, i) => a + x * post[i], 0);
  const sd = Math.sqrt(GRID.reduce((a, x, i) => a + (x - mean) ** 2 * post[i], 0));
  return { mean, sd };
}
function update(post, lik) {
  const p = post.map((v, i) => v * lik(GRID[i]));
  const s = p.reduce((a, b) => a + b, 0) || 1;
  return p.map((v) => v / s);
}
const logistic = (x) => 1 / (1 + Math.exp(-x));
// P(correct | ability x) for an item of difficulty b with guessing chance c.
const pCorrect = (x, b, c) => c + (1 - c) * logistic(1.8 * (x - b + 0.25));

function observe(st, skill, b, outcome, guess) {
  const post = st.post[skill];
  if (!post) return;
  if (outcome === 'correct') st.post[skill] = update(post, (x) => pCorrect(x, b, guess));
  else if (outcome === 'wrong') st.post[skill] = update(post, (x) => 1 - pCorrect(x, b, guess));
  // "don't know" is honest: no guessing involved, and slightly weaker evidence than a wrong answer
  else if (outcome === 'dontknow') st.post[skill] = update(post, (x) => 1 - 0.9 * logistic(1.8 * (x - b + 0.25)));
}
function observeLevel(st, skill, level, sd) {
  if (!st.post[skill] || level == null) return;
  st.post[skill] = update(st.post[skill], (x) => Math.exp(-((x - level) ** 2) / (2 * sd * sd)) + 0.02);
}

// ---------------- state ----------------
function newState({ target, native, kind = 'initial', skills, prior }) {
  const p = store.ensureProfile(target, native);
  const tested = skills && skills.length ? skills : cefr.SKILLS.slice();
  const post = {};
  for (const s of tested) {
    const base = kind === 'recheck' && p[s] != null ? p[s] : prior != null ? prior : p.overall != null ? p.overall : 3;
    post[s] = normalPrior(base, kind === 'recheck' ? 0.8 : 1.3);
  }
  const speakingCount = tested.includes('speaking') ? (kind === 'recheck' ? 1 : 3) : 0;
  return {
    runId: crypto.randomBytes(4).toString('hex'),
    target, native: native || p.native, kind, skills: tested, startedAt: Date.now(),
    phase: kind === 'recheck' && p.interests.length ? 'items' : 'interests',
    interests: p.interests || [],
    post, history: [], used: [], speakingCount, speakingDone: 0, speakingSkipped: false,
    maxItems: kind === 'recheck' ? 8 : 15, minItems: kind === 'recheck' ? 4 : 8,
    current: null, speech: [],
  };
}

function expectedTotal(st) {
  const done = st.history.length;
  const sds = st.skills.map((s) => stats(st.post[s]).sd);
  const worst = Math.max(...sds);
  // rough: each further item narrows the estimate; never shows "item N of M" to the user
  const more = worst < 0.55 && done >= st.minItems ? 0 : Math.ceil(Math.max(0, (worst - 0.5) / 0.12));
  return Math.min(st.maxItems, Math.max(st.minItems, done + more, done + 1));
}

function progress(st) {
  const total = expectedTotal(st);
  const done = st.history.length;
  const frac = st.phase === 'done' ? 1 : st.phase === 'interests' ? 0.03 : Math.min(0.95, 0.08 + (done / total) * 0.87);
  const lang = st.native === 'en' ? 'en' : 'ru';
  const stages = STAGES[lang];
  const cur = st.current;
  const stage = st.phase === 'interests' ? 0 : st.phase === 'done' ? 4 : cur && cur.type === 'speaking' ? 3 : cur && cur.type === 'listening' ? 1 : 2;
  return { fraction: +frac.toFixed(3), stage, stages, remainingMin: Math.max(1, Math.round(((total - done) * SEC_PER_ITEM) / 60)) };
}

// ---------------- choosing the next task ----------------
function lastTypes(st, n) {
  return st.history.slice(-n).map((h) => h.type);
}

function chooseNext(st) {
  const done = st.history.length;
  const sds = Object.fromEntries(st.skills.map((s) => [s, stats(st.post[s])]));
  // stop early when confident enough
  const confident = st.skills.every((s) => sds[s].sd < (s === 'speaking' ? 0.7 : 0.55));
  const speakingLeft = st.speakingCount - st.speakingDone > 0 && !st.speakingSkipped;
  if (done >= st.maxItems || (done >= st.minItems && confident && !(speakingLeft && st.speakingDone === 0 && st.skills.includes('speaking')))) return null;

  const recent = lastTypes(st, 2);
  const tooMany = (type) => recent.length === 2 && recent.every((t) => t === type);

  // speaking slots: after the warm-up, then spread out
  const speakAt = st.kind === 'recheck' ? [2] : [3, 7, 11];
  if (speakingLeft && done >= speakAt[st.speakingDone] && !tooMany('speaking') && lastTypes(st, 1)[0] !== 'speaking') {
    const sp = SPEAKING[st.target === 'ru' ? 'ru' : 'en'][st.speakingDone];
    if (sp) return { type: 'speaking', item: sp };
  }

  const items = bank(st.target).filter((it) => !st.used.includes(it.id));
  const warmup = done < 3 && st.kind !== 'recheck';
  const avail = TYPES.filter((t) => st.skills.includes(t) && items.some((it) => it.type === t));
  let candidates = avail.filter((t) => !tooMany(t));
  // a re-check of a single skill: repeating the type is unavoidable
  if (!candidates.length && !(speakingLeft && SPEAKING[st.target === 'ru' ? 'ru' : 'en'][st.speakingDone])) candidates = avail;
  if (!candidates.length) return speakingLeft ? { type: 'speaking', item: SPEAKING[st.target === 'ru' ? 'ru' : 'en'][st.speakingDone] } : null;
  let type;
  if (warmup) type = candidates.find((t) => !st.history.some((h) => h.type === t)) || candidates[0];
  else type = candidates.sort((a, b) => sds[b].sd - sds[a].sd)[0];
  const skill = type;
  // warm-up: clearly easier than expected (about 1.5 levels below), so the first answers succeed
  const targetLevel = warmup ? Math.max(1, sds[skill].mean - 1.5) : sds[skill].mean;
  const pool = items.filter((it) => it.type === type);
  const themed = (it) => (st.interests.includes(it.theme) ? -0.3 : it.theme === 'everyday' ? -0.1 : 0);
  pool.sort((a, b) => Math.abs(a.level - targetLevel) + themed(a) - (Math.abs(b.level - targetLevel) + themed(b)));
  return { type, item: pool[0] };
}

function shuffle(n) {
  const order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// The task as the client sees it (no answer key).
async function present(st, next, tts) {
  const it = next.item;
  if (next.type === 'speaking') {
    const theme = THEME_WORD[st.target === 'ru' ? 'ru' : 'en'][st.interests[0] || 'everyday'] || '';
    const prompt = it.prompt.replace('{theme}', theme);
    st.current = { id: it.id, type: 'speaking', level: it.level, prompt };
    let audio = null;
    try {
      audio = (await tts.synthesize([{ lang: st.target, text: prompt }], { nativeLang: st.native })).audio;
    } catch {}
    return { id: it.id, type: 'speaking', prompt, hint: it.hint, audio };
  }
  const order = it.options ? shuffle(it.options.length) : null;
  st.current = { id: it.id, type: it.type, level: it.level, format: it.format || 'choice', order, shownAt: Date.now() };
  const out = { id: it.id, type: it.type, format: it.format || 'choice', question: it.question, sentence: it.sentence || null, options: order ? order.map((i) => it.options[i]) : null };
  if (it.type === 'listening') {
    out.format = 'choice';
    try {
      out.audio = (await tts.synthesize([{ lang: st.target, text: it.audio }], { voices: { [st.target]: it.voice }, rate: it.rate, nativeLang: st.native })).audio;
    } catch (e) {
      out.audioError = e.message;
    }
    out.voice = it.voice;
  }
  return out;
}

// ---------------- evaluation of free speech (Claude, Gemma as fallback) ----------------
async function evaluateSpeech(st, prompt, text, runner) {
  const T = st.target === 'ru' ? 'Russian' : 'English';
  const N = st.native === 'en' ? 'English' : 'Russian';
  const sys = `You are an experienced CEFR examiner of spoken ${T}. The learner (native ${N}) answered a question aloud; you get the speech-recognition transcript ` +
    `(punctuation may be missing, recognition errors are possible — do not penalise them). Rate fluency, vocabulary range, grammar accuracy and coherence. ` +
    `Short answers can still show level. Output ONLY JSON: {"level":"B1","fluency":"B1","vocabulary":"B1+","grammar":"A2+","coherence":"B1",` +
    `"in_target_language":true,"mistakes":[{"wrong":"...","right":"...","category":"tenses|articles|prepositions|word order|agreement|vocabulary|other"}],` +
    `"strength":"one short positive remark in ${N}"}`;
  const user = `Question: ${prompt}\nTranscript: ${text}`;
  const r = await runner('evaluate', sys, user);
  return r;
}

// ---------------- results ----------------
function estimates(st) {
  const out = {};
  for (const s of st.skills) {
    const { mean, sd } = stats(st.post[s]);
    out[s] = { level: cefr.snap(mean), raw: +mean.toFixed(2), sd: +sd.toFixed(2) };
  }
  return out;
}

const CAN_DO = {
  ru: {
    listening: ['понимаешь отдельные простые фразы', 'понимаешь простые фразы на знакомые темы', 'понимаешь сериалы с субтитрами', 'понимаешь большую часть сериалов, иногда даже без субтитров', 'смотришь фильмы без субтитров', 'понимаешь почти всё, включая быструю речь и акценты'],
    vocabulary: ['знаешь самые нужные слова', 'уверенно знаешь базовую лексику', 'знаешь слова для повседневных тем', 'знаешь много слов и фразовых глаголов', 'у тебя богатый словарь, включая идиомы', 'словарь как у образованного носителя'],
    grammar: ['строишь простые предложения', 'правильно говоришь о настоящем и прошлом', 'уверенно пользуешься основными временами', 'справляешься со сложными конструкциями', 'точно используешь сложную грамматику', 'грамматика почти безупречна'],
    speaking: ['можешь сказать пару фраз о себе', 'можешь рассказать о себе и своих делах', 'можешь рассказать историю и объяснить своё мнение', 'свободно говоришь на большинство тем', 'говоришь бегло и естественно', 'говоришь как носитель'],
  },
  en: {
    listening: ['you catch simple phrases', 'you follow simple phrases on familiar topics', 'you follow series with subtitles', 'you follow most series, sometimes without subtitles', 'you watch films without subtitles', 'you understand nearly everything, even fast speech'],
    vocabulary: ['you know the key words', 'you know the basic vocabulary well', 'you know words for everyday topics', 'you know lots of words and expressions', 'you have a rich vocabulary, idioms included', 'your vocabulary is near-native'],
    grammar: ['you build simple sentences', 'you talk about present and past correctly', 'you use the main tenses with confidence', 'you handle complex structures', 'you use complex grammar accurately', 'your grammar is nearly flawless'],
    speaking: ['you can say a few phrases about yourself', 'you can talk about yourself and your day', 'you can tell a story and explain your opinion', 'you speak freely on most topics', 'you speak fluently and naturally', 'you speak like a native'],
  },
};
const SKILL_NAME = { ru: { listening: 'понимание на слух', vocabulary: 'словарный запас', grammar: 'грамматика', speaking: 'разговорная речь' }, en: { listening: 'listening', vocabulary: 'vocabulary', grammar: 'grammar', speaking: 'speaking' } };

function templateSummary(st, est) {
  const lang = st.native === 'en' ? 'en' : 'ru';
  const skills = Object.keys(est).sort((a, b) => est[b].raw - est[a].raw);
  const strengths = skills.slice(0, 2).map((s) => {
    const t = CAN_DO[lang][s][Math.max(0, Math.min(5, Math.floor(est[s].level) - 1))];
    return lang === 'ru' ? `Ты уже ${t}.` : `${t[0].toUpperCase() + t.slice(1)}.`;
  });
  const weak = skills.slice().reverse();
  const growthText = {
    ru: { listening: 'Привыкнуть к быстрой живой речи — будем чаще переслушивать фразы и разбирать их.', vocabulary: 'Расширить словарь — я буду подсвечивать новые для тебя слова в субтитрах.', grammar: 'Закрепить грамматику — буду мягко поправлять главное в твоих фразах.', speaking: 'Больше говорить вслух — буду чаще задавать короткие вопросы.' },
    en: { listening: "Get used to fast natural speech — we'll replay and unpack lines more often.", vocabulary: "Grow your vocabulary — I'll highlight words that are new for you in subtitles.", grammar: "Polish grammar — I'll gently correct the key things in your phrases.", speaking: "Speak more — I'll ask short questions more often." },
  }[lang];
  const growth = weak.slice(0, 3).map((s) => growthText[s]);
  while (growth.length < 3) growth.push(lang === 'ru' ? 'Смотреть видео по интересам каждый день — даже 15 минут дают заметный эффект.' : 'Watch videos you enjoy daily — even 15 minutes makes a difference.');
  return { strengths, growth };
}

async function summarize(st, est, overall, runner) {
  const base = templateSummary(st, est);
  const lang = st.native === 'en' ? 'en' : 'ru';
  try {
    const sys = `You write a short, warm, encouraging summary of a language placement for a learner, in ${lang === 'ru' ? 'Russian' : 'English'}. ` +
      'Never use words like "bad", "fail", "low level", "weak". First what already works (concrete, e.g. "Ты уже понимаешь сериалы с субтитрами"), ' +
      'then exactly 3 growth areas in plain words, each with what the app will do about it. Address the learner informally ("ты" in Russian). ' +
      'Output ONLY JSON: {"strengths":["...","..."],"growth":["...","...","..."],"next":"one sentence about what we do next"}';
    const user = JSON.stringify({
      target_language: st.target === 'ru' ? 'Russian' : 'English',
      levels: Object.fromEntries(Object.entries(est).map(([k, v]) => [k, cefr.label(v.level)])), overall: cefr.label(overall),
      interests: st.interests, speech_notes: st.speech.map((s) => s.eval && s.eval.strength).filter(Boolean),
      typical_mistakes: st.speech.flatMap((s) => (s.eval && s.eval.mistakes) || []).slice(0, 5),
      wrong_answers: st.history.filter((h) => h.outcome !== 'correct' && h.type !== 'speaking').map((h) => `${h.type} ${cefr.label(h.level)}`),
    });
    const r = await runner('summary', sys, user);
    if (r && Array.isArray(r.strengths) && Array.isArray(r.growth) && r.growth.length >= 3) {
      return { strengths: r.strengths.slice(0, 3), growth: r.growth.slice(0, 3), next: r.next || '', provider: r._provider };
    }
  } catch (e) {
    log.warn('summary: ' + e.message);
  }
  return { ...base, next: lang === 'ru' ? 'Дальше я подстрою объяснения, вопросы и подсказки под твой уровень и буду замечать, как ты растёшь.' : "From now on I'll tune explanations, questions and hints to your level and notice how you grow.", provider: 'template' };
}

// Final (or preliminary) result; writes the profile following the jump-protection rules.
async function finish(st, runner, { partial = false } = {}) {
  const est = estimates(st);
  const p = store.getProfile(st.target);
  const levels = {};
  for (const s of cefr.SKILLS) levels[s] = est[s] ? est[s].level : p[s];
  // speaking skipped: keep previous value or derive from the others (never invent a high score)
  if (st.skills.includes('speaking') && st.speakingDone === 0) levels.speaking = p.speaking != null ? p.speaking : cefr.snap(Math.min(levels.grammar || 3, levels.vocabulary || 3) - 0.5);
  const vals = cefr.SKILLS.map((s) => levels[s]).filter((v) => v != null);
  const overall = cefr.snap(vals.reduce((a, b) => a + b, 0) / vals.length);
  const sds = Object.values(est).map((e) => e.sd);
  const confidence = +Math.max(0, Math.min(1, 1 - (sds.reduce((a, b) => a + b, 0) / sds.length) / 1.3)).toFixed(2) * (partial ? 0.7 : 1);
  const summary = partial ? templateSummary(st, est) : await summarize(st, est, overall, runner);

  const before = { overall: p.overall, ...Object.fromEntries(cefr.SKILLS.map((s) => [s, p[s]])) };
  const isTested = p.source === 'test' || p.source === 'recheck';
  // a partial test refines a self-assessment but never overrides a finished test
  const apply = !partial || !isTested;
  if (apply) {
    store.updateProfile(st.target, {
      ...levels, overall, confidence: +confidence.toFixed(2), source: partial ? 'partial' : st.kind === 'recheck' ? 'recheck' : 'test',
      assessed_at: Date.now(), practice_at_assess: p.practice_sec, interests: st.interests,
      offers: { ...p.offers, recheckOffer: null, fullTest: partial ? p.offers.fullTest : 'done' },
    });
  }
  store.addAssessment(st.target, {
    kind: partial ? 'partial' : st.kind, overall, ...levels, confidence,
    details: { estimates: est, items: st.history.length, summary, interests: st.interests, applied: apply },
  });
  for (const s of st.speech) for (const m of (s.eval && s.eval.mistakes) || []) store.addMistake(st.target, { ...m, source: 'test' });
  track(partial ? 'partial' : 'complete', st, { items: st.history.length, minutes: +((Date.now() - st.startedAt) / 60000).toFixed(1) });
  // "what changed" only makes sense against an earlier test, not against a rough self-assessment
  const changes = !isTested || partial ? [] : cefr.SKILLS.filter((s) => before[s] != null && levels[s] != null && levels[s] !== before[s]).map((s) => ({ skill: s, from: cefr.label(before[s]), to: cefr.label(levels[s]) }));
  return {
    partial, applied: apply, overall: cefr.label(overall), overallValue: overall, confidence,
    skills: Object.fromEntries(cefr.SKILLS.map((s) => [s, { label: cefr.label(levels[s]), value: levels[s], tested: !!est[s] && !(s === 'speaking' && st.speakingDone === 0) }])),
    strengths: summary.strengths, growth: summary.growth, next: summary.next, changes,
    previous: before.overall != null ? cefr.label(before.overall) : null,
  };
}

// ---------------- public API (one running test per target language) ----------------
function publicState(st) {
  return { kind: st.kind, phase: st.phase, progress: progress(st), interests: st.interests, answered: st.history.length };
}

async function start({ target, native, kind = 'initial', skills, restart = false }, tts) {
  let st = store.loadTest(target);
  if (st && !restart) return { resume: true, ...publicState(st), message: resumeText(st) };
  const p = store.ensureProfile(target, native);
  st = newState({ target, native, kind, skills, prior: p.source === 'self' ? p.overall : undefined });
  store.saveTest(target, st);
  track('start', st);
  return { resume: false, ...publicState(st), next: await nextTask(st, tts) };
}

function resumeText(st) {
  const m = progress(st).remainingMin;
  return st.native === 'en' ? `Shall we continue? About ${m} min left.` : `Продолжим? Осталось около ${m} мин.`;
}

async function nextTask(st, tts) {
  if (st.phase === 'interests') {
    st.current = { type: 'interests' };
    store.saveTest(st.target, st);
    return { type: 'interests', options: INTERESTS[st.native === 'en' ? 'en' : 'ru'] };
  }
  const n = chooseNext(st);
  if (!n) return null;
  const task = await present(st, n, tts);
  store.saveTest(st.target, st);
  return task;
}

// Continue an interrupted test: re-present the current task.
async function current({ target }, tts) {
  const st = store.loadTest(target);
  if (!st) return { none: true };
  let task;
  if (st.phase === 'interests' || !st.current) task = await nextTask(st, tts);
  else {
    const it = st.current.type === 'speaking' ? SPEAKING[st.target === 'ru' ? 'ru' : 'en'].find((s) => s.id === st.current.id) : bank(st.target).find((x) => x.id === st.current.id);
    task = it ? await present(st, { type: st.current.type, item: it }, tts) : await nextTask(st, tts);
    store.saveTest(st.target, st);
  }
  track('resume', st);
  return { ...publicState(st), next: task };
}

async function answer({ target, ...a }, tts, runner) {
  const st = store.loadTest(target);
  if (!st) throw Object.assign(new Error('Нет начатого знакомства'), { status: 404 });
  const lang = st.native === 'en' ? 'en' : 'ru';
  let reaction = pick(REACT[lang].ok);
  let fact = null;

  if (st.phase === 'interests') {
    st.interests = (Array.isArray(a.interests) ? a.interests : []).filter((x) => typeof x === 'string').slice(0, 4);
    if (!st.interests.length) st.interests = ['everyday'];
    st.phase = 'items';
    reaction = lang === 'ru' ? 'Отлично! Буду подбирать задания на эти темы.' : "Great! I'll pick tasks on these topics.";
  } else {
    const cur = st.current;
    if (!cur || (a.id && a.id !== cur.id)) throw Object.assign(new Error('Задание устарело, обновите страницу'), { status: 409 });
    if (cur.type === 'speaking') {
      const text = String(a.text || '').trim();
      if (a.skip || !text) {
        st.speakingSkipped = !!a.skipAll;
        st.speakingDone++;
        st.history.push({ id: cur.id, type: 'speaking', level: cur.level, outcome: 'skipped' });
        reaction = lang === 'ru' ? 'Хорошо, без проблем!' : 'Sure, no problem!';
      } else {
        let ev = null;
        try {
          ev = await evaluateSpeech(st, cur.prompt, text, runner);
        } catch (e) {
          log.warn('speech evaluation failed: ' + e.message);
        }
        const lv = ev && cefr.parse(ev.level);
        const inTarget = ev ? ev.in_target_language !== false : true;
        if (lv != null && inTarget) {
          observeLevel(st, 'speaking', lv, 0.6);
          // speech also says something about grammar and vocabulary (weaker evidence)
          if (cefr.parse(ev.grammar) != null) observeLevel(st, 'grammar', cefr.parse(ev.grammar), 1.1);
          if (cefr.parse(ev.vocabulary) != null) observeLevel(st, 'vocabulary', cefr.parse(ev.vocabulary), 1.1);
        }
        st.speech.push({ id: cur.id, text: text.slice(0, 1000), voice: !!a.voice, eval: ev });
        st.speakingDone++;
        st.history.push({ id: cur.id, type: 'speaking', level: cur.level, outcome: lv != null ? 'scored' : 'unscored', scored: lv });
        reaction = inTarget ? (ev && ev.strength) || pick(REACT[lang].speak) : lang === 'ru' ? 'Спасибо! В следующий раз попробуй ответить на изучаемом языке — хоть парой слов.' : 'Thanks! Next time try a few words in the language you learn.';
      }
    } else {
      const it = bank(st.target).find((x) => x.id === cur.id);
      let outcome;
      if (a.dontKnow) outcome = 'dontknow';
      else if (cur.format === 'type') {
        const v = String(a.text || '').trim().toLowerCase();
        outcome = it.accept.some((x) => x.toLowerCase() === v) ? 'correct' : 'wrong';
      } else outcome = cur.order[Number(a.choice)] === it.answer ? 'correct' : 'wrong';
      const guess = cur.format === 'type' ? 0.02 : 1 / (it.options ? it.options.length : 3);
      observe(st, it.type, it.level, outcome, guess);
      st.used.push(it.id);
      st.history.push({ id: it.id, type: it.type, level: it.level, outcome, ms: Date.now() - (cur.shownAt || Date.now()) });
      if (outcome === 'dontknow') reaction = pick(REACT[lang].dk);
      // neutral reaction (no right/wrong marks); now and then a useful phrase on the topic
      if (it.fact && (outcome === 'correct' || Math.random() < 0.5)) fact = it.fact;
    }
  }
  st.current = null;
  const next = await nextTask(st, tts);
  if (!next) {
    st.phase = 'done';
    store.saveTest(st.target, null);
    const result = await finish(st, runner);
    return { reaction, fact, done: true, progress: progress(st), result };
  }
  return { reaction, fact, done: false, progress: progress(st), next };
}

// The user leaves: keep the progress, give a preliminary level.
async function pause({ target, reason = 'pause' }, runner) {
  const st = store.loadTest(target);
  if (!st) return { none: true };
  track(reason === 'abandon' ? 'abandon' : 'pause', st, { at_item: st.current && st.current.id, at_type: st.current && st.current.type, at_level: st.current && st.current.level });
  if (st.history.filter((h) => h.type !== 'speaking').length < 3) return { preliminary: null, ...publicState(st) };
  // one preliminary record per amount of progress (pagehide can fire several times)
  if (st.partialAt === st.history.length && st.lastPrelim) return { preliminary: st.lastPrelim, ...publicState(st) };
  const prelim = await finish({ ...st, post: { ...st.post } }, runner, { partial: true });
  st.partialAt = st.history.length;
  st.lastPrelim = prelim;
  store.saveTest(target, st);
  return { preliminary: prelim, ...publicState(st) };
}

function cancel({ target }) {
  const st = store.loadTest(target);
  if (st) track('cancel', st);
  store.saveTest(target, null);
  return { ok: true };
}

function status(target) {
  const st = store.loadTest(target);
  return st ? { inProgress: true, ...publicState(st), message: resumeText(st) } : { inProgress: false };
}

module.exports = { start, current, answer, pause, cancel, status, track, _internals: { GRID, stats, normalPrior, observe, chooseNext, estimates, newState } };
