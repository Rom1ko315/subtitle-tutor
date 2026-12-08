'use strict';
// HTTP API of the learning module:
//   /assess/*   — the "let's get to know each other" test and short re-checks
//   /learning/* — profile, quick self-assessment, practice time, "new for you" words, video fit, progress, export
const express = require('express');
const cefr = require('./cefr');
const store = require('./db');
const assess = require('./assess');
const adapt = require('./adapt');
const passive = require('./passive');
const recheck = require('./recheck');
const tts = require('../tts');
const router = require('../router');
const settings = require('../settings');
const log = require('../log').logger('learning');

const runner = (task, system, user) => router.learningTask(task, system, user);
const requestRunner = (req) => (task, system, user) => router.learningTask(task, system, user, req.modelSignal);

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (req.modelSignal?.aborted) return;
    log.error(`${req.method} ${req.originalUrl}: ${e.message}`);
    res.status(e.status || 500).json({ error: e.message, detail: e.code === 'local_failed' ? e.detail : undefined });
  });

function pair(src = {}) {
  const native = src.nativeLang === 'en' || src.native === 'en' ? 'en' : 'ru';
  const t = src.target || src.targetLang;
  const target = t === 'ru' || t === 'en' ? t : native === 'ru' ? 'en' : 'ru';
  return { target, native };
}

function view(p) {
  if (!p || p.overall == null) return null;
  return {
    target: p.target, native: p.native, overall: cefr.label(p.overall), overallValue: p.overall,
    skills: Object.fromEntries(cefr.SKILLS.map((s) => [s, { label: cefr.label(p[s]), value: p[s] }])),
    confidence: p.confidence, source: p.source, assessedAt: p.assessed_at, interests: p.interests,
    practiceHours: +(p.practice_sec / 3600).toFixed(1),
  };
}

// ---------------- /assess ----------------
const a = express.Router();

a.use((req, res, next) => {
  if (!settings.get().features.assessment) return res.sendStatus(404);
  next();
});

a.post('/start', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.kind === 'recheck' && !settings.get().features.recheck) return res.sendStatus(404);
  const { target, native } = pair(b);
  const p = store.ensureProfile(target, native);
  let kind = b.kind === 'recheck' ? 'recheck' : 'initial';
  let skills = Array.isArray(b.skills) ? b.skills.filter((s) => cefr.SKILLS.includes(s)) : null;
  const tested = ['test', 'recheck', 'partial', 'passive'].includes(p.source);
  if (kind === 'recheck' && !tested) kind = 'initial'; // nothing to re-check yet
  if (kind === 'recheck' && !(skills && skills.length)) {
    const r = recheck.evaluate(target);
    skills = (r.due && r.due.skills) || (r.offer && r.offer.skills) || cefr.SKILLS.slice();
  }
  if (p.source === 'self' && kind === 'initial') recheck.markOffer(target, 'fullTest', 'accepted');
  res.json(await assess.start({ target, native, kind, skills, restart: !!b.restart }, tts));
}));

a.get('/current', wrap(async (req, res) => res.json(await assess.current(pair(req.query), tts))));
a.get('/status', (req, res) => res.json(assess.status(pair(req.query).target)));

a.post('/answer', wrap(async (req, res) => {
  const b = req.body || {};
  res.json(await assess.answer({ ...b, target: pair(b).target }, tts, requestRunner(req)));
}));

// sendBeacon from a closing page sends text/plain
a.post('/pause', express.text({ type: 'text/plain' }), wrap(async (req, res) => {
  let b = req.body || {};
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      b = {};
    }
  }
  res.json(await assess.pause({ target: pair(b).target, reason: b.reason === 'abandon' ? 'abandon' : 'pause' }, requestRunner(req)));
}));

a.post('/cancel', (req, res) => res.json(assess.cancel({ target: pair(req.body).target })));

// ---------------- /learning ----------------
const l = express.Router();
const SELF = { simple: 2, subs: 3.5, nosubs: 4.5 };

function saveSelfProfile(p, level, confidence) {
  const levels = Object.fromEntries(cefr.SKILLS.map((s) => [s, level]));
  return store.updateProfile(p.target, {
    ...levels, overall: level, confidence, source: 'self', assessed_at: Date.now(), practice_at_assess: p.practice_sec,
  });
}

l.get('/profile', (req, res) => {
  const { target, native } = pair(req.query);
  const features = settings.get().features;
  let p = store.getProfile(target);
  if (!features.assessment && p?.overall == null) {
    p = saveSelfProfile(p || store.ensureProfile(target, native), SELF.subs, 0.25);
  }
  const r = features.recheck && p?.overall != null ? recheck.evaluate(target) : null;
  const last = features.recheck && p?.offers?.lastChange;
  res.json({
    target, native, profile: view(p), test: features.assessment ? assess.status(target) : null,
    recheck: r && { due: r.due, offer: r.offer, fullTestOffer: r.fullTestOffer },
    lastChange: last && !last.seen ? last : null,
    ttsRateOffset: adapt.ttsRateOffset(target),
  });
});

// "Start right away": one of three statements instead of the test (can be refined later).
l.post('/self', (req, res) => {
  const b = req.body || {};
  const { target, native } = pair(b);
  const lv = b.level ? cefr.parse(b.level) : Object.hasOwn(SELF, b.choice) ? SELF[b.choice] : null;
  if (lv == null) return res.status(400).json({ error: 'Неизвестный вариант' });
  const p = store.ensureProfile(target, native);
  if (['test', 'recheck'].includes(p.source) && !b.force) return res.json({ profile: view(p), kept: true });
  const updated = saveSelfProfile(p, lv, b.level ? 0.35 : 0.25);
  const levels = Object.fromEntries(cefr.SKILLS.map((s) => [s, updated[s]]));
  store.addAssessment(target, { kind: 'self', overall: lv, ...levels, confidence: 0.25, details: { choice: b.choice || b.level } });
  assess.track('self', null, { choice: b.choice || 'manual' });
  res.json({ profile: view(updated) });
});

l.post('/practice', (req, res) => {
  const b = req.body || {};
  const { target } = pair(b);
  const sec = Number(b.seconds);
  if (!(sec > 0)) return res.json({ ok: false });
  if (!store.getProfile(target)) store.ensureProfile(target, pair(b).native);
  passive.recordPractice(target, { seconds: sec, lang: b.lang, subs: b.subs !== false });
  res.json({ ok: true });
});

// "New for you" words in subtitle lines.
l.post('/mark', (req, res) => {
  const b = req.body || {};
  const { target } = pair(b);
  const lines = (Array.isArray(b.lines) ? b.lines : [b.text]).slice(0, 30).map((t) => String(t || '').slice(0, 500));
  res.json({ words: lines.map((t) => adapt.newWords(t, b.lang || target, target)) });
});

l.post('/word', (req, res) => {
  const b = req.body || {};
  const { target } = pair(b);
  if (!b.word || !['known', 'learning', 'problem'].includes(b.status)) return res.status(400).json({ error: 'word/status' });
  store.touchWord(target, b.word, { status: b.status, level: cefr.wordLevel(b.word, target) });
  res.json({ ok: true });
});

l.post('/fit', (req, res) => {
  const b = req.body || {};
  const { target, native } = pair(b);
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 2000).map((x) => ({ text: String(x.text || ''), start: Number(x.start) || 0, end: Number(x.end) || 0 }));
  const fit = adapt.videoFit(lines, b.lang || target, target, native);
  // Task 11: the verdict word goes to the journal's channel fit log.
  if (fit && b.videoId) journalStats.saveFit({ videoId: b.videoId, channelId: b.channelId, channel: b.channel, verdict: fit.verdict });
  res.json({ fit });
});

l.post('/offer', (req, res) => {
  const b = req.body || {};
  const offers = recheck.markOffer(pair(b).target, String(b.kind || ''), String(b.action || ''));
  res.json({ ok: !!offers });
});

l.post('/tick', wrap(async (req, res) => {
  if (!settings.get().features.evalTracking) return res.json({ processed: 0 });
  res.json({ processed: await passive.tick(runner, { force: !!(req.body && req.body.force) }) });
}));

const journalStats = require('./progress');

// ---------------- progress ----------------
function progress(target) {
  const p = store.getProfile(target);
  const history = store.assessments(target).map((x) => ({
    at: x.at, kind: x.kind, overall: x.overall,
    ...Object.fromEntries(cefr.SKILLS.map((s) => [s, x[s]])),
  }));
  const words = store.words(target);
  const learned = words.filter((w) => w.status === 'known' || (w.correct >= 2 && w.correct > w.wrong));
  const days = store.practice(target);
  const DAY = 864e5;
  const now = Date.now();
  const recentFrom = now - 21 * DAY;
  const byCat = new Map();
  for (const m of store.mistakes(target)) {
    const c = byCat.get(m.category) || { category: m.category, old: 0, recent: 0, example: null, last: 0 };
    if (m.at < recentFrom) c.old++;
    else c.recent++;
    if (m.at < recentFrom || !c.example) c.example = { wrong: m.wrong, right: m.correct };
    c.last = Math.max(c.last, m.at);
    byCat.set(m.category, c);
  }
  const cats = [...byCat.values()];
  return {
    profile: view(p),
    history,
    words: {
      learned: learned.length, learning: words.filter((w) => w.status === 'learning').length, problem: words.filter((w) => w.status === 'problem').length,
      recentLearned: learned.sort((x, y) => y.last_at - x.last_at).slice(0, 12).map((w) => w.word),
    },
    practice: {
      hours: +(days.reduce((s, d) => s + d.seconds, 0) / 3600).toFixed(1),
      last7: +(days.filter((d) => new Date(d.day).getTime() >= now - 7 * DAY).reduce((s, d) => s + d.seconds, 0) / 3600).toFixed(1),
      days: days.slice(-60).map((d) => ({ day: d.day, minutes: Math.round(d.seconds / 60) })),
    },
    resolvedMistakes: cats.filter((c) => c.old >= 2 && c.recent === 0).map((c) => ({ category: c.category, count: c.old, example: c.example })),
    currentMistakes: cats.filter((c) => c.recent > 0).sort((x, y) => y.recent - x.recent).slice(0, 5).map((c) => ({ category: c.category, count: c.recent, example: c.example })),
  };
}

// Task 11: journal block (hours, share, mark density, pool, channel fit); CEFR parts stay behind features.assessment on the panel.
l.get('/progress', (req, res) => res.json({ ...progress(pair(req.query).target), journal: journalStats.stats() }));

const SKILL_RU = { listening: 'Понимание на слух', vocabulary: 'Словарный запас', grammar: 'Грамматика', speaking: 'Разговорная речь' };
const SKILL_EN = { listening: 'Listening', vocabulary: 'Vocabulary', grammar: 'Grammar', speaking: 'Speaking' };
const KIND_RU = { initial: 'знакомство', test: 'знакомство', recheck: 'переоценка', partial: 'предварительно', passive: 'по прогрессу', self: 'самооценка' };

// Task 11 sections: plain facts, no grades, no streaks.
function journalMarkdown(out, ru) {
  const j = journalStats.stats();
  const h = (x) => (Math.round(x * 10) / 10).toString();
  const verdict = ru ? { easy: 'легко', good: 'подходит', challenging: 'сложновато', hard: 'трудно' } : { easy: 'easy', good: 'good fit', challenging: 'challenging', hard: 'hard' };
  out.push(ru ? '## Журнал' : '## Journal', '');
  if (ru) {
    out.push(`- Английский: **${h(j.enHours)}** ч всего, ${h(j.weekEnHours)} ч за 7 дней; доля ${Math.round(j.enShare * 100)}% (за неделю ${Math.round(j.weekEnShare * 100)}%)`);
    out.push(`- Чтение: ${h(j.readingHours)} ч; каналов и тем с английским: ${j.topics}`);
    out.push(`- За 30 дней: ${j.markDensity == null ? '—' : j.markDensity} меток на 10 мин английского видео`);
    out.push(`- Пул слов: ${j.pool.active} активных, ${j.pool.retired} снято`);
  } else {
    out.push(`- English: **${h(j.enHours)}** h total, ${h(j.weekEnHours)} h in 7 days; share ${Math.round(j.enShare * 100)}% (week ${Math.round(j.weekEnShare * 100)}%)`);
    out.push(`- Reading: ${h(j.readingHours)} h; channels and topics with English: ${j.topics}`);
    out.push(`- Last 30 days: ${j.markDensity == null ? '—' : j.markDensity} marks per 10 min of English video`);
    out.push(`- Word pool: ${j.pool.active} active, ${j.pool.retired} retired`);
  }
  for (const c of j.channels) {
    const fit = journalStats.VERDICTS.filter((v) => c.fit[v]).map((v) => `${verdict[v]} ×${c.fit[v]}`).join(', ');
    const back = c.days >= 2 ? (ru ? `возвращался ${journalStats.daysWord(c.days)}` : `came back on ${c.days} days`) : '';
    if (fit || back) out.push(`- ${c.name}: ${[fit, back].filter(Boolean).join(' · ')}`);
  }
  out.push('');
}

function markdown(target, native) {
  const g = progress(target);
  const ru = native !== 'en';
  const S = ru ? SKILL_RU : SKILL_EN;
  const L = cefr.label;
  const date = (t) => new Date(t).toISOString().slice(0, 10);
  const out = [];
  out.push(ru ? `# Мой прогресс — ${target === 'en' ? 'английский' : 'русский'}` : `# My progress — ${target === 'en' ? 'English' : 'Russian'}`, '');
  out.push(ru ? `_Экспорт: ${date(Date.now())}_` : `_Exported: ${date(Date.now())}_`, '');
  const assessmentOn = !!settings.get().features.assessment; // level, history, words, mistakes read as grades otherwise
  if (assessmentOn && g.profile) {
    out.push(ru ? `## Текущий уровень: ${g.profile.overall}` : `## Current level: ${g.profile.overall}`, '');
    out.push(ru ? '| Навык | Уровень |' : '| Skill | Level |', '|---|---|');
    for (const s of cefr.SKILLS) out.push(`| ${S[s]} | ${g.profile.skills[s].label} |`);
    out.push('');
  }
  if (assessmentOn && g.history.length) {
    out.push(ru ? '## История оценок' : '## Assessment history', '');
    out.push(ru ? '| Дата | Как | Общий | Слух | Слова | Грамматика | Речь |' : '| Date | How | Overall | Listening | Vocabulary | Grammar | Speaking |', '|---|---|---|---|---|---|---|');
    for (const h of g.history) out.push(`| ${date(h.at)} | ${ru ? KIND_RU[h.kind] || h.kind : h.kind} | ${L(h.overall)} | ${L(h.listening)} | ${L(h.vocabulary)} | ${L(h.grammar)} | ${L(h.speaking)} |`);
    out.push('');
  }
  journalMarkdown(out, ru);
  if (assessmentOn) {
    out.push(ru ? '## Практика' : '## Practice', '');
    out.push(ru ? `- Всего часов: **${g.practice.hours}** (за последние 7 дней: ${g.practice.last7})` : `- Total hours: **${g.practice.hours}** (last 7 days: ${g.practice.last7})`);
    out.push(ru ? `- Выучено слов: **${g.words.learned}**, в процессе: ${g.words.learning}, трудных: ${g.words.problem}` : `- Words learned: **${g.words.learned}**, learning: ${g.words.learning}, tricky: ${g.words.problem}`);
    if (g.words.recentLearned.length) out.push((ru ? '- Недавно освоенные: ' : '- Recently learned: ') + g.words.recentLearned.join(', '));
    out.push('');
    if (g.resolvedMistakes.length) {
      out.push(ru ? '## Ошибки, которые ушли' : '## Mistakes that went away', '');
      for (const m of g.resolvedMistakes) out.push(`- **${m.category}**: ~~${m.example.wrong}~~ → ${m.example.right}`);
      out.push('');
    }
    if (g.currentMistakes.length) {
      out.push(ru ? '## Над чем работаем' : '## Working on', '');
      for (const m of g.currentMistakes) out.push(`- **${m.category}** (${m.count}): ${m.example.wrong} → ${m.example.right}`);
      out.push('');
    }
  }
  return out.join('\n');
}

l.get('/export.md', (req, res) => {
  const { target, native } = pair(req.query);
  res.type('text/markdown; charset=utf-8').send(markdown(target, native));
});

// Background: analyse finished conversation sessions (Gemma, then one Claude note).
let timer = null;
function startBackground() {
  if (timer || !settings.get().features.evalTracking) return;
  timer = setInterval(() => passive.tick(runner).catch((e) => log.warn('tick: ' + e.message)), 2 * 60 * 1000);
  timer.unref();
}

module.exports = { assess: a, learning: l, startBackground, progress, markdown, pair };
