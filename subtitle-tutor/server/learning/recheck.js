'use strict';
// Re-assessment logic.
//  - scheduled: every N weeks or every M hours of practice (config learning.recheckWeeks / recheckHours),
//    a short test only for skills whose passive metrics moved;
//  - unscheduled: passive metrics disagree with the level two weeks in a row (>85% correct answers, or many
//    mistakes) -> the tutor offers "Looks like it's getting easier. Check in 5 minutes?";
//  - jump protection: the level goes up without a test only after a sustained two-week shift, one half-step
//    at a time; it never goes down without a test.
const cefr = require('./cefr');
const store = require('./db');
const passive = require('./passive');
const settings = require('../settings');
const log = require('../log').logger('recheck');

const DAY = 864e5;

function cfg() {
  return { recheckWeeks: 4, recheckHours: 10, offerCooldownDays: 7, ...((settings.get() || {}).learning || {}) };
}

// Passive estimate of each skill for one time window (null = not enough data).
function estimate(p, m) {
  const est = {};
  const level = (s) => (p[s] != null ? p[s] : p.overall);
  const byRate = (s) => {
    const b = m.bySkill[s];
    if (!b || b.n < 4) return null;
    const r = b.correct / b.n;
    return r > 0.85 ? level(s) + 0.5 : r < 0.5 ? level(s) - 0.5 : level(s);
  };
  // listening: answers about the video, translation requests, watching without subtitles
  let l = byRate('listening');
  if (l == null && m.translatesPerHour != null) l = m.translatesPerHour > 6 ? level('listening') - 0.5 : m.translatesPerHour < 1 && m.nosubsHours >= 0.5 ? level('listening') + 0.5 : level('listening');
  est.listening = l;
  // vocabulary: which words get looked up
  let v = byRate('vocabulary');
  if (v == null && m.lookups >= 5 && m.lookupLevel != null) v = m.lookupLevel <= level('vocabulary') - 0.5 ? level('vocabulary') - 0.5 : m.lookupLevel >= level('vocabulary') + 1.5 ? level('vocabulary') + 0.5 : level('vocabulary');
  est.vocabulary = v;
  // grammar: answers + level of the learner's own sentences
  const g = [byRate('grammar'), m.grammarLevel].filter((x) => x != null);
  est.grammar = g.length ? g.reduce((a, b) => a + b, 0) / g.length : null;
  // speaking: level of spoken messages
  est.speaking = m.speechLevel != null && m.utterances >= 2 ? m.speechLevel : byRate('speaking');
  return est;
}

function evaluate(target, now = Date.now()) {
  const p = store.getProfile(target);
  if (!p || p.overall == null) return { due: null, offer: null, fullTestOffer: false, profile: false };
  const c = cfg();
  const offers = { ...p.offers };
  const w1 = passive.metrics(target, now - 14 * DAY, now - 7 * DAY);
  const w2 = passive.metrics(target, now - 7 * DAY, now);
  const e1 = estimate(p, w1);
  const e2 = estimate(p, w2);
  const out = { due: null, offer: null, fullTestOffer: false, passiveChange: null, metrics: { previousWeek: w1, lastWeek: w2 }, estimates: { previousWeek: e1, lastWeek: e2 } };

  // answers to the tutor's questions disagree with the level two weeks in a row
  const enough = (w) => w.exercises >= 5;
  const easy = enough(w1) && enough(w2) && w1.correctRate > 0.85 && w2.correctRate > 0.85;
  const errRate = (w) => (w.utterances >= 3 ? w.mistakes / w.utterances : 0);
  const hard = (enough(w1) && enough(w2) && w1.correctRate < 0.5 && w2.correctRate < 0.5) || (errRate(w1) >= 3 && errRate(w2) >= 3);
  const offeredAt = offers.recheckOfferAt || 0;
  const cooldown = offeredAt && now - offeredAt < c.offerCooldownDays * DAY;
  // a check is offered first; the level moves without a test only if that offer was ignored for a while
  const askFirst = easy && (!offeredAt || cooldown);

  // 1) sustained upward shift of a skill -> +0.5 without a test (never downwards)
  const raised = [];
  for (const s of askFirst ? [] : cefr.SKILLS) {
    const lv = p[s] != null ? p[s] : p.overall;
    const lastRaise = (offers.passiveRaiseAt || {})[s] || 0;
    if (e1[s] != null && e2[s] != null && e1[s] >= lv + 0.5 && e2[s] >= lv + 0.5 && now - lastRaise > 14 * DAY && lv < 6) {
      raised.push({ skill: s, from: lv, to: cefr.snap(lv + 0.5) });
    }
  }
  if (raised.length) {
    const patch = {};
    for (const r of raised) patch[r.skill] = r.to;
    const levels = cefr.SKILLS.map((s) => (patch[s] != null ? patch[s] : p[s])).filter((x) => x != null);
    patch.overall = cefr.snap(levels.reduce((a, b) => a + b, 0) / levels.length);
    offers.passiveRaiseAt = { ...(offers.passiveRaiseAt || {}), ...Object.fromEntries(raised.map((r) => [r.skill, now])) };
    offers.lastChange = { at: now, reason: 'passive', changes: raised.map((r) => ({ skill: r.skill, from: cefr.label(r.from), to: cefr.label(r.to) })), seen: false };
    store.updateProfile(target, { ...patch, offers });
    store.addAssessment(target, { kind: 'passive', overall: patch.overall, ...Object.fromEntries(cefr.SKILLS.map((s) => [s, patch[s] != null ? patch[s] : p[s]])), confidence: p.confidence, details: { raised, metrics: { w1, w2 } } }, now);
    log.info(`passive raise ${target}: ${raised.map((r) => `${r.skill} ${cefr.label(r.from)}→${cefr.label(r.to)}`).join(', ')}`);
    out.passiveChange = offers.lastChange;
  }

  // 2) scheduled re-check
  const tested = ['test', 'recheck', 'partial', 'passive'].includes(p.source) && p.assessed_at;
  const snoozed = offers.recheckSnoozeUntil && now < offers.recheckSnoozeUntil;
  if (tested && !snoozed) {
    const weeks = (now - p.assessed_at) / (7 * DAY);
    const hours = (p.practice_sec - (p.practice_at_assess || 0)) / 3600;
    if (weeks >= c.recheckWeeks || hours >= c.recheckHours) {
      const shifted = cefr.SKILLS.filter((s) => {
        const lv = p[s] != null ? p[s] : p.overall;
        return [e1[s], e2[s]].some((x) => x != null && Math.abs(x - lv) >= 0.5);
      });
      out.due = { reason: weeks >= c.recheckWeeks ? 'timer' : 'hours', weeks: +weeks.toFixed(1), hours: +hours.toFixed(1), skills: shifted.length ? shifted : cefr.SKILLS.slice() };
      out.dueNoted = !!offers.dueNotedAt && now - offers.dueNotedAt < 3 * DAY;
    }
  }

  // 3) unscheduled: metrics disagree with the level two weeks in a row (lowering is possible only through this test)
  if (!out.due && !raised.length && !cooldown && !snoozed) {
    if (easy || hard) {
      const skills = cefr.SKILLS.filter((s) => {
        const lv = p[s] != null ? p[s] : p.overall;
        return e2[s] != null && (easy ? e2[s] > lv : e2[s] < lv);
      });
      const ru = easy ? 'Похоже, тебе уже проще. Проверим за 5 минут?' : 'Кажется, сейчас многое даётся непросто. Давай за 5 минут уточним уровень, чтобы я подстроился?';
      const en = easy ? 'Looks like this is getting easier for you. Shall we check in 5 minutes?' : "Seems some things feel tough right now. Shall we fine-tune your level in 5 minutes so I can adjust?";
      out.offer = { reason: easy ? 'easier' : 'harder', skills: skills.length ? skills : cefr.SKILLS.slice(), text: p.native === 'en' ? en : ru };
    }
  }

  // 4) self-assessed learners: offer the full "get to know you" once, gently, later
  if (p.source === 'self' && !offers.fullTest) {
    const days = (now - (p.assessed_at || p.created_at)) / DAY;
    if (p.practice_sec >= 3600 || days >= 3) out.fullTestOffer = true;
  }
  return out;
}

// Marks an offer as shown / snoozed so it is not repeated.
function markOffer(target, kind, action, now = Date.now()) {
  const p = store.getProfile(target);
  if (!p) return null;
  const offers = { ...p.offers };
  if (kind === 'recheck' && action === 'shown') offers.recheckOfferAt = now;
  if (kind === 'recheck' && action === 'later') offers.recheckSnoozeUntil = now + 3 * DAY;
  if (kind === 'due') offers.dueNotedAt = now;
  if (kind === 'fullTest') offers.fullTest = action === 'accepted' ? 'accepted' : 'offered';
  if (kind === 'change' && offers.lastChange) offers.lastChange = { ...offers.lastChange, seen: true };
  store.updateProfile(target, { offers });
  return offers;
}

module.exports = { evaluate, estimate, markOffer, cfg };
