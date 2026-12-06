'use strict';
// Level adaptation: the compact learner profile for the tutor's system prompt, level rules
// (language mix, i+1, correction depth, question difficulty), TTS speed, "new for you" words, video fit.
const cefr = require('./cefr');
const store = require('./db');

const LANG = { ru: 'Russian', en: 'English' };

function profileFor(target) {
  const p = store.getProfile(target);
  return p && p.overall != null ? p : null;
}

// Rules per level band. Kept short: they go into every session's system prompt.
function levelRules(p, native, target) {
  const N = LANG[native];
  const T = LANG[target];
  const b = cefr.band(p.overall);
  const lv = cefr.label(p.overall);
  const next = cefr.label(Math.min(6, p.overall + 0.5));
  const rules = {
    A: [
      `Speak mostly ${N} (about 80%). Use ${T} only for short key phrases and examples with A1–A2 words; ${T} sentences under 8 words.`,
      `i+1: at most ONE new ${T} word or structure per reply, always with its ${N} translation.`,
      `Correct only the single most important mistake, in one short ${N} sentence, then move on. Never list several corrections.`,
      `Questions (Companion mode, quizzes): simple yes/no or either/or, about concrete things on screen; offer the answer options.`,
      `Explain grammar without terminology, with one tiny example.`,
    ],
    B: [
      `Mix both languages roughly half and half: ${T} at ${lv}–${next} level for examples and simple talk, ${N} for new concepts and grammar.`,
      `i+1: vocabulary at the learner's level or one step above (${next}); briefly gloss words above that.`,
      `Correct the main mistakes (at most 2) and add one tip to sound more natural.`,
      `Questions: open ones — why, what do you think, retell, how would you say it; occasionally ask to repeat a line aloud.`,
    ],
    C: [
      `Speak mostly ${T} (85%+), switch to ${N} only when the learner asks or for a subtle nuance.`,
      `Use rich natural ${T}: idioms, phrasal verbs, collocations, register differences; no simplifying.`,
      `Correct subtle points too: naturalness, collocations, register, style, pronunciation nuances — several are fine if useful.`,
      `Questions: nuance, subtext, irony, alternative phrasings, debate the characters' choices.`,
    ],
  }[b];
  const skills = cefr.SKILLS.filter((s) => p[s] != null);
  const weak = skills.filter((s) => p[s] <= p.overall - 0.5);
  if (weak.includes('listening')) rules.push('Listening is the weakest skill: slow down, offer to replay lines, quote the exact words that were said.');
  if (weak.includes('speaking')) rules.push('Speaking is weaker: invite short spoken answers often, praise attempts.');
  if (weak.includes('grammar')) rules.push('Grammar is weaker: point out one pattern at a time with a model sentence.');
  if (weak.includes('vocabulary')) rules.push('Vocabulary is weaker: recycle words the learner looked up, explain new words simply.');
  return rules;
}

function topMistakes(target, limit = 4) {
  const since = Date.now() - 60 * 864e5;
  const rows = store.mistakes(target, { since });
  const byCat = new Map();
  for (const m of rows) {
    const c = byCat.get(m.category) || { category: m.category, n: 0, example: null };
    c.n++;
    c.example = m;
    byCat.set(m.category, c);
  }
  return [...byCat.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}

function problemWords(target, limit = 10) {
  return store
    .words(target)
    .filter((w) => w.status === 'problem' || w.lookups >= 2 || w.wrong > w.correct)
    .sort((a, b) => b.lookups + b.wrong - (a.lookups + a.wrong))
    .slice(0, limit)
    .map((w) => w.word);
}

// Compact profile (well under ~500 tokens). Same text while the profile version is unchanged,
// so the system prompt stays byte-identical and Claude's prompt cache keeps hitting.
const cache = new Map();
function promptBlock(target, native) {
  const p = profileFor(target);
  if (!p) return '';
  const key = `${target}:${native}:${p.version}`;
  if (cache.has(key)) return cache.get(key);
  const L = cefr.label;
  const lines = [
    `[LEARNER PROFILE — ${LANG[target]}] Overall ${L(p.overall)}: listening ${L(p.listening)}, vocabulary ${L(p.vocabulary)}, grammar ${L(p.grammar)}, speaking ${L(p.speaking)}` +
      ` (source: ${p.source || '?'}, confidence ${Math.round((p.confidence || 0) * 100)}%).`,
  ];
  if (p.interests && p.interests.length) lines.push(`Interests: ${p.interests.join(', ')} — use them for examples and questions.`);
  const tm = topMistakes(target);
  if (tm.length) lines.push('Typical mistakes: ' + tm.map((m) => `${m.category} (e.g. "${m.example.wrong}" → "${m.example.correct}")`).join('; ') + '.');
  const pw = problemWords(target);
  if (pw.length) lines.push(`Problem words (recycle them): ${pw.join(', ')}.`);
  if (p.notes) lines.push(`Tutor notes: ${String(p.notes).slice(0, 300)}`);
  lines.push('[ADAPT TO THIS LEVEL]');
  for (const r of levelRules(p, native, target)) lines.push('- ' + r);
  const text = lines.join('\n');
  cache.clear();
  cache.set(key, text);
  return text;
}

// Short level hint for the local model's small prompts.
function shortHint(target, native) {
  const p = profileFor(target);
  if (!p) return '';
  const b = cefr.band(p.overall);
  const N = LANG[native];
  const T = LANG[target];
  return {
    A: ` The learner is ${cefr.label(p.overall)} (beginner): write mostly in ${N}, only very simple short ${T}.`,
    B: ` The learner is ${cefr.label(p.overall)} (intermediate): mix ${N} and simple ${T}, open questions.`,
    C: ` The learner is ${cefr.label(p.overall)} (advanced): write mostly in ${T}, ask about nuance.`,
  }[b];
}

// Speech rate offset (percent) for the target-language voice, by listening level.
function ttsRateOffset(target) {
  const p = profileFor(target);
  if (!p) return 0;
  const l = p.listening ?? p.overall;
  return l < 1.75 ? -20 : l < 2.75 ? -12 : l < 3.75 ? -6 : l < 4.75 ? -2 : 0;
}

// Dictionary style by vocabulary level.
function dictionaryHint(target, native) {
  const p = profileFor(target);
  if (!p) return '';
  const v = p.vocabulary ?? p.overall;
  if (v < 2.75) return ` The learner is a beginner: keep "meaning" very short and simple in ${LANG[native]}; the example must use only very common words.`;
  if (v >= 4.75) return ` The learner is advanced: add a short ${LANG[target]} definition and a register note (formal/informal/slang) inside "meaning".`;
  return '';
}

// Words in a subtitle line that are above the learner's vocabulary level and not known yet.
function newWords(text, lang, target) {
  const p = profileFor(target);
  if (!p || lang !== target) return [];
  const v = p.vocabulary ?? p.overall;
  const known = store.wordStatus(target);
  const out = [];
  const toks = cefr.tokenize(text);
  toks.forEach((tok, i) => {
    const w = cefr.normWord(tok);
    if (!w || w.length < 3) return;
    // capitalised words inside a sentence are usually names
    if (i > 0 && /^\p{Lu}/u.test(tok) && !/[.!?…]\s*$/.test(text.slice(0, text.indexOf(tok)))) return;
    const lv = cefr.wordLevel(w, lang);
    if (lv == null || lv > 6) return; // unknown token: probably a name or a recognition error
    if (lv > v + 0.25 && known.get(w) !== 'known') out.push(w);
  });
  return [...new Set(out)];
}

// How well a video fits the learner: vocabulary coverage and speech rate.
function videoFit(lines, lang, target, native) {
  const p = profileFor(target);
  if (!p || lang !== target || !lines.length) return null;
  const prof = cefr.textProfile(lines, lang);
  if (prof.words < 40) return null;
  const v = p.vocabulary ?? p.overall;
  const l = p.listening ?? p.overall;
  const above = prof.levels.filter((x) => x > v + 0.25).length / Math.max(1, prof.levels.length);
  // comfortable speech rate grows with listening level
  const maxWpm = [0, 100, 120, 145, 170, 200, 240][Math.min(6, Math.max(1, Math.round(l)))];
  let score = above <= 0.04 ? 0 : above <= 0.09 ? 1 : above <= 0.15 ? 2 : 3;
  if (prof.wpm && prof.wpm > maxWpm) score += prof.wpm > maxWpm * 1.25 ? 2 : 1;
  const verdict = score <= 0 ? 'easy' : score === 1 ? 'good' : score === 2 ? 'challenging' : 'hard';
  const ru = { easy: 'Легко для тебя — можно смотреть без пауз', good: 'Отлично подходит: немного нового, всё понятно', challenging: 'Сложновато, но полезно — используй паузы и 🌐', hard: 'Пока трудно: много новых слов или быстрая речь. Можно смотреть с субтитрами на 0.75×' };
  const en = { easy: 'Easy for you — watch freely', good: 'Great fit: a little new, mostly clear', challenging: 'Challenging but useful — pause and translate often', hard: 'Hard for now: many new words or fast speech. Try subtitles at 0.75×' };
  return {
    verdict, text: (native === 'en' ? en : ru)[verdict],
    newWordShare: +(above * 100).toFixed(1), wpm: prof.wpm, textLevel: cefr.label(prof.p95), words: prof.words,
  };
}

module.exports = { promptBlock, shortHint, ttsRateOffset, dictionaryHint, newWords, videoFit, levelRules, topMistakes, problemWords };
