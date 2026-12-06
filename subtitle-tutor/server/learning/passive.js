'use strict';
// Passive assessment during normal use: translation requests, dictionary lookups, answers to the tutor's
// questions (Claude marks them in its reply), mistakes in the learner's speech and writing, practice time.
// After each conversation session (10 min of silence) Gemma extracts mistakes and a level estimate from
// the learner's messages, then Claude writes a one-line note into the profile.
const cefr = require('./cefr');
const store = require('./db');
const log = require('../log').logger('passive');

const IDLE_MS = Number(process.env.ST_SESSION_IDLE_MS) || 10 * 60 * 1000;
const sessions = new Map(); // videoId -> {target, native, msgs: [{text, at, voice}], lastAt, evals}

function recordTranslate(target, { text, lang }) {
  if (lang && lang !== target) return;
  const prof = cefr.textProfile([{ text, start: 0, end: 0 }], target);
  store.addEvent(target, { type: 'translate', skill: 'listening', value: 1, level: prof.p95, meta: { chars: String(text || '').length } });
}

function recordLookup(target, { word, lang }) {
  if (lang && lang !== target) return;
  const level = cefr.wordLevel(word, target);
  const cur = store.words(target).find((w) => w.word === String(word).toLowerCase());
  store.touchWord(target, word, { lookups: 1, level, status: cur && cur.lookups >= 1 ? 'problem' : 'learning' });
  store.addEvent(target, { type: 'lookup', skill: 'vocabulary', value: 1, level, meta: { word } });
}

// Claude's own judgement of the learner's last message (eval field of the reply).
function recordEval(target, ev, { videoId } = {}) {
  if (!ev || typeof ev !== 'object') return;
  const p = store.getProfile(target);
  const s = sessions.get(videoId);
  if (s) s.evals++;
  if (ev.correct === true || ev.correct === false) {
    const skill = ['listening', 'vocabulary', 'grammar', 'speaking'].includes(ev.skill) ? ev.skill : 'listening';
    store.addEvent(target, { type: 'exercise', skill, value: ev.correct ? 1 : 0, level: p && p.overall });
  }
  for (const m of Array.isArray(ev.mistakes) ? ev.mistakes.slice(0, 5) : []) store.addMistake(target, { ...m, source: 'chat', videoId });
  for (const w of Array.isArray(ev.known_words) ? ev.known_words.slice(0, 10) : []) store.touchWord(target, w, { correct: 1 });
}

function recordPractice(target, { seconds, lang, subs }) {
  if (lang !== target) return; // only time with content in the language being learnt
  store.addPractice(target, seconds, { nosubs: subs === false });
}

// Learner's own messages, analysed after the session ends.
function noteUtterance(videoId, { target, native, text, voice }) {
  const t = String(text || '').trim();
  if (!t) return;
  const s = sessions.get(videoId) || { target, native, msgs: [], lastAt: 0, evals: 0 };
  s.msgs.push({ text: t.slice(0, 600), at: Date.now(), voice: !!voice });
  if (s.msgs.length > 60) s.msgs.shift();
  s.lastAt = Date.now();
  sessions.set(videoId, s);
}

const share = (text, target) => {
  const c = (text.match(/[Ѐ-ӿ]/g) || []).length;
  const l = (text.match(/[A-Za-z]/g) || []).length;
  return target === 'ru' ? c / Math.max(1, c + l) : l / Math.max(1, c + l);
};

// runner(task, system, user) -> parsed JSON (Gemma first for "session", Claude for "insight")
async function processSession(videoId, s, runner) {
  sessions.delete(videoId);
  const own = s.msgs.filter((m) => share(m.text, s.target) > 0.6 && m.text.split(/\s+/).length >= 3);
  const T = s.target === 'ru' ? 'Russian' : 'English';
  const N = s.native === 'en' ? 'English' : 'Russian';
  let analysis = null;
  if (own.length) {
    try {
      analysis = await runner(
        'session',
        `You analyse a language learner's messages in ${T} (native ${N}; voice messages are speech-recognition transcripts — ignore punctuation). ` +
          'Output ONLY JSON: {"level":"B1","grammar":"B1","vocabulary":"B1","mistakes":[{"wrong":"...","right":"...","category":"tenses|articles|prepositions|word order|agreement|vocabulary|other"}]}',
        own.map((m, i) => `${i + 1}. ${m.voice ? '(voice) ' : ''}${m.text}`).join('\n')
      );
    } catch (e) {
      log.warn('session analysis: ' + e.message);
    }
  }
  if (analysis) {
    const lv = cefr.parse(analysis.level);
    if (lv != null) store.addEvent(s.target, { type: 'speech_level', skill: own.some((m) => m.voice) ? 'speaking' : 'grammar', value: lv, meta: { n: own.length } });
    const g = cefr.parse(analysis.grammar);
    if (g != null) store.addEvent(s.target, { type: 'speech_level', skill: 'grammar', value: g, meta: { n: own.length } });
    // Claude already reported mistakes for its own turns; Gemma's list fills the gap when Claude was not used
    if (!s.evals) for (const m of (analysis.mistakes || []).slice(0, 8)) store.addMistake(s.target, { ...m, source: 'session', videoId });
  }
  // One short Claude note per session, from the aggregated metrics (not the raw chat).
  const p = store.getProfile(s.target);
  if (!p || p.overall == null) return { analysis };
  try {
    const m = metrics(s.target, Date.now() - 14 * 864e5, Date.now());
    const note = await runner(
      'insight',
      `You are a language tutor keeping short notes about a learner of ${T}. Given the profile and recent metrics, write ONE note (max 200 characters, in English) ` +
        'that will help you teach next time (what to focus on, what improved). Output ONLY JSON: {"note":"..."}',
      JSON.stringify({ levels: { overall: cefr.label(p.overall), listening: cefr.label(p.listening), vocabulary: cefr.label(p.vocabulary), grammar: cefr.label(p.grammar), speaking: cefr.label(p.speaking) }, previous_note: p.notes, session: { messages: own.length, analysis }, metrics: m })
    );
    if (note && note.note) store.updateProfile(s.target, { notes: String(note.note).slice(0, 300) });
  } catch (e) {
    log.warn('session insight: ' + e.message);
  }
  return { analysis };
}

async function tick(runner, { force = false } = {}) {
  const done = [];
  for (const [videoId, s] of [...sessions]) {
    if (force || Date.now() - s.lastAt > IDLE_MS) {
      done.push(videoId);
      await processSession(videoId, s, runner).catch((e) => log.warn(e.message));
    }
  }
  return done;
}

// Aggregates for a time window: used by the re-check logic and the progress screen.
function metrics(target, from, to) {
  const ev = store.events(target, { since: from }).filter((e) => e.at < to);
  const ex = ev.filter((e) => e.type === 'exercise');
  const bySkill = {};
  for (const e of ex) {
    const b = (bySkill[e.skill] = bySkill[e.skill] || { n: 0, correct: 0 });
    b.n++;
    b.correct += e.value;
  }
  const speech = ev.filter((e) => e.type === 'speech_level');
  const lookups = ev.filter((e) => e.type === 'lookup');
  const prac = store.practice(target).filter((d) => new Date(d.day).getTime() >= from - 864e5 && new Date(d.day).getTime() < to);
  const hours = prac.reduce((a, d) => a + d.seconds, 0) / 3600;
  const mistakesN = store.mistakes(target, { since: from }).filter((m) => m.at < to).length;
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  return {
    exercises: ex.length,
    correctRate: ex.length ? +(ex.reduce((a, e) => a + e.value, 0) / ex.length).toFixed(2) : null,
    bySkill,
    speechLevel: avg(speech.filter((e) => e.skill === 'speaking').map((e) => e.value)),
    grammarLevel: avg(speech.filter((e) => e.skill === 'grammar').map((e) => e.value)),
    lookups: lookups.length,
    lookupLevel: avg(lookups.map((e) => e.level).filter((x) => x != null)),
    translatesPerHour: hours > 0.2 ? +(ev.filter((e) => e.type === 'translate').length / hours).toFixed(1) : null,
    hours: +hours.toFixed(2),
    nosubsHours: +(prac.reduce((a, d) => a + d.nosubs_seconds, 0) / 3600).toFixed(2),
    mistakes: mistakesN,
    utterances: speech.length,
  };
}

module.exports = { recordTranslate, recordLookup, recordEval, recordPractice, noteUtterance, tick, metrics, processSession, sessions };
