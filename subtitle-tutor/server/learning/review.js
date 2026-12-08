'use strict';
// Review («Разбор») of unreviewed marks + two recommendations (Task 9).
// Pure core (selectMarks, buildInput, parseAndEnforce, runModel with an injected `ask`, buildFacts, isSuspect)
// works without the DB; the DB/route layer below loads ./db lazily. Logs never contain mark text or model output.
//
// Pipeline: marks of the last 24 h → recognition check (one short call) → suspect/flagged lines stay on the
// server (at most one «переслушай» item) → the review call explains up to 3 other lines → every other mark of
// the run is a compact line, so nothing is lost silently. Older marks are stamped without a word.
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { detectLang } = require('../lang');
const log = require('../log').logger('review');

const DEFAULT_PROMPT = path.join(__dirname, '..', 'tutor', 'review.md');
const DEFAULT_CHECK_PROMPT = path.join(__dirname, '..', 'tutor', 'review-check.md');
const LIMITS = {
  marks: 30, items: 3, unclear: 1, blind: 10, graceMs: 30_000, recentMs: 24 * 60 * 60_000,
  text: 200, near: 150, video: 80, term: 60, user: 12_000,
  itemTerm: 120, meaning: 400, example: 200, fact: 200,
};
const MODEL = { task: 'review-marks', role: 'tutor', temperature: 0, maxTokens: 900, timeoutMs: 60_000 };
// Recognition-error check before the review: one short batch call.
const CHECK = { task: 'review-check', role: 'tutor', temperature: 0, maxTokens: 60, timeoutMs: 15_000 };
const KINDS = new Set(['meaning', 'chunks']);
const ALLOWED_RECS = new Set(['video', 'rest', 'repeat']);
const UNCLEAR_MEANING = 'Похоже на ошибку распознавания, переслушай.';
const REST_TEXT = 'русский вечер';
const BOM = new RegExp('^' + String.fromCharCode(0xfeff));

// ---------------------------------------------------------------- pure helpers

const letterWords = (text) => String(text ?? '').toLowerCase().match(/\p{L}+/gu) ?? [];
const factWords = (text) => String(text ?? '').normalize('NFC').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? [];
const primaryLang = (value) => (typeof value === 'string' ? value.trim().toLowerCase().split(/[-_]/)[0] : '') || '';
const markId = (mark) => Number(mark.mark_id ?? mark.id);
const hasText = (mark) => typeof mark.text === 'string' && mark.text.trim() !== '';
const hasAlt = (mark) => typeof mark.alt_text === 'string' && mark.alt_text.trim() !== '';

function clip(value, limit) {
  return String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit).trim();
}

// Jaccard overlap of lowercased letter-only word tokens.
function overlap(a, b) {
  const x = new Set(letterWords(a));
  const y = new Set(letterWords(b));
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return shared / (x.size + y.size - shared);
}

// YouTube's line for the moment differs in meaning from the recognized one (same language only).
function isSuspect(mark) {
  if (!hasText(mark) || !hasAlt(mark)) return false;
  const textLang = primaryLang(mark.text_lang || mark.lang);
  const altLang = primaryLang(mark.alt_lang);
  if (textLang !== altLang) return false;
  return overlap(mark.text, mark.alt_text) < 0.5;
}

const flaggedMark = (mark) => mark.suspect === true || isSuspect(mark);

// Language tag first; without any tag the text's alphabet decides ('' = unknown).
const markLang = (mark) => primaryLang(mark.text_lang || mark.lang) || detectLang(String(mark.text ?? ''), '');

function isYouTube(url) {
  try {
    return /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * rows: unreviewed marks, newest first. Returns:
 * model = recent English marks with text (≤30, the review candidates); extra = recent English ones beyond 30;
 * blind = recent marks without text in English or an unknown language (≤10); old = older than 24 h;
 * stamp = every eligible mark; waiting = young YouTube marks whose late text may still arrive (not stamped).
 */
function selectMarks(rows, now = Date.now()) {
  const picked = { model: [], extra: [], blind: [], old: [], stamp: [], waiting: 0 };
  for (const row of rows) {
    const created = Date.parse(row.created_at);
    const age = Number.isFinite(created) ? now - created : 0;
    if (age < LIMITS.graceMs && isYouTube(row.url) && (!hasText(row) || (row.source === 'asr' && !hasAlt(row)))) {
      picked.waiting++;
      continue;
    }
    picked.stamp.push(row);
    if (age > LIMITS.recentMs) {
      picked.old.push(row);
      continue;
    }
    const lang = markLang(row);
    if (!hasText(row)) {
      if ((lang === '' || lang === 'en') && picked.blind.length < LIMITS.blind) picked.blind.push(row);
      continue;
    }
    if (lang !== 'en') continue;
    (picked.model.length < LIMITS.marks ? picked.model : picked.extra).push(row);
  }
  return picked;
}

function promptFile() {
  return process.env.ST_REVIEW_PROMPT || DEFAULT_PROMPT;
}

function loadPrompt(file = promptFile()) {
  return fs.readFileSync(file, 'utf8').replace(BOM, '');
}

const checkPromptFile = () => process.env.ST_REVIEW_CHECK_PROMPT || DEFAULT_CHECK_PROMPT;

// Input of the recognition check: {lines:[{id, prev, text, next}]}, same clipping as the review.
function buildCheckInput(marks) {
  const lines = (Array.isArray(marks) ? marks : []).filter(hasText).map((mark) => ({
    id: markId(mark), prev: clip(mark.prev, LIMITS.near), text: clip(mark.text, LIMITS.text), next: clip(mark.next, LIMITS.near),
  }));
  return { system: loadPrompt(checkPromptFile()), user: JSON.stringify({ lines }), ids: lines.map(({ id }) => id) };
}

function videoLabel(mark) {
  if (typeof mark.video === 'string') return clip(mark.video, LIMITS.video);
  return clip([mark.channel, mark.title].map((part) => clip(part, LIMITS.video)).filter(Boolean).join(' — '), LIMITS.video);
}

function modelMark(mark) {
  const out = {
    mark_id: markId(mark), video: videoLabel(mark), source: clip(mark.source, 20),
    text: clip(mark.text, LIMITS.text), prev: clip(mark.prev, LIMITS.near), next: clip(mark.next, LIMITS.near),
  };
  const alt = clip(mark.alt_text, LIMITS.text);
  if (alt) out.alt_text = alt;
  const term = clip(mark.term, LIMITS.term);
  if (term) out.term = term;
  return out;
}

function modelContext(context = {}) {
  return {
    facts: (Array.isArray(context.facts) ? context.facts : []).map((fact) => clip(fact, LIMITS.fact)).filter(Boolean),
    channels: (Array.isArray(context.channels) ? context.channels : []).map((name) => clip(name, LIMITS.video)).filter(Boolean),
    conversationAllowed: context.conversationAllowed === true,
    afterPause: context.afterPause === true,
  };
}

/**
 * marks: newest first (DB rows or fixture-shaped {mark_id, video, ...}); marks without text are never sent.
 * Returns {system, user, marks} where marks are the input objects that fit into the budget.
 */
function buildInput(marks, context) {
  const ctx = modelContext(context);
  let kept = (Array.isArray(marks) ? marks : []).filter(hasText);
  const render = (list) => {
    // Marks of one video stay together, videos in order of their newest mark.
    const groups = new Map();
    for (const mark of list) {
      const key = mark.video_id || videoLabel(mark);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(mark);
    }
    const ordered = [...groups.values()].flat();
    return { ordered, user: JSON.stringify({ marks: ordered.map(modelMark), context: ctx }) };
  };
  let rendered = render(kept);
  while (rendered.user.length > LIMITS.user && kept.length > 1) {
    kept = kept.slice(0, -1); // drop the oldest
    rendered = render(kept);
  }
  return { system: loadPrompt(), user: rendered.user, marks: rendered.ordered };
}

function invalid(reason) {
  return Object.assign(new Error('invalid review answer: ' + reason), { code: 'invalid_json' });
}

// Top-level JSON objects of a model answer, in order (text around them, code fences and broken objects skipped).
function jsonObjects(raw) {
  const text = String(raw ?? '');
  const out = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = depth > 0;
    } else if (ch === '{') {
      if (depth++ === 0) start = i;
    } else if (ch === '}' && depth > 0 && --depth === 0) {
      try {
        const value = JSON.parse(text.slice(start, i + 1));
        if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value);
      } catch {}
    }
  }
  return out;
}

// The first object is the answer; E4B sometimes puts the recommendations into a second object.
function parseAnswer(raw) {
  const [json, ...rest] = jsonObjects(raw);
  if (!json) throw invalid('not an object');
  if (!Array.isArray(json.items)) throw invalid('no items');
  if (!Array.isArray(json.recommendations)) {
    const more = rest.find((other) => Array.isArray(other.recommendations));
    if (more) return { ...json, recommendations: more.recommendations };
  }
  return json;
}

// {"bad":[id,...]} from the first object; anything unexpected (unknown ids included) → no flags.
function parseCheck(raw, ids) {
  const known = new Set(ids);
  const bad = jsonObjects(raw)[0]?.bad;
  if (!Array.isArray(bad)) return [];
  const out = [];
  for (const value of bad) {
    const id = Number(value);
    if (!known.has(id)) return [];
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

// Channel facts: [{channel, fact}] — the channel named in a fact (works for any fact wording).
function channelFacts(facts, channels) {
  return channels.map((channel) => ({ channel, fact: facts.find((fact) => fact.includes(` к ${channel} в `)) })).filter(({ fact }) => fact);
}

// The channel a recommendation is about: named in its text or reason, else by word overlap, else the top one.
function pickChannel(rec, pairs) {
  const said = clip(rec.text, 300) + ' ' + clip(rec.reason, 300);
  const named = pairs.find(({ channel }) => said.includes(channel));
  if (named) return named;
  const words = new Set(factWords(said));
  let best = pairs[0];
  let bestScore = 0;
  for (const pair of pairs) {
    const score = new Set(factWords(pair.channel).filter((word) => words.has(word))).size;
    if (score > bestScore) {
      best = pair;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The server writes the texts: the model only chooses the type and, through its text or reason, the channel.
 * video → «ещё один выпуск <канал>», repeat → «пересмотреть сцену из <канал>» (reason = that channel's fact),
 * rest → «русский вечер» with no reason. Other types become rest. Exactly 2, no duplicates.
 */
function recommendations(list, facts, { channels = [] } = {}) {
  const pairs = channelFacts(facts, channels.map((name) => clip(name, LIMITS.video)).filter(Boolean));
  const video = (pair) => pair
    ? { type: 'video', text: `ещё один выпуск ${pair.channel}`, reason: pair.fact }
    : { type: 'video', text: 'ещё одно видео на английском', reason: '' };
  const rest = () => ({ type: 'rest', text: REST_TEXT, reason: '' });
  let repaired = 0;
  const recs = [];
  const push = (rec) => {
    if (recs.length < 2 && !recs.some(({ text }) => text === rec.text)) recs.push(rec);
    else repaired++;
  };
  for (const rec of Array.isArray(list) ? list : []) {
    if (!rec || typeof rec !== 'object') {
      repaired++;
      continue;
    }
    if (!ALLOWED_RECS.has(rec.type) || rec.type === 'rest') {
      push(rest());
      continue;
    }
    const pair = pickChannel(rec, pairs);
    if (rec.type === 'repeat' && !pair) {
      repaired++;
      continue;
    }
    push(rec.type === 'repeat' ? { type: 'repeat', text: `пересмотреть сцену из ${pair.channel}`, reason: pair.fact } : video(pair));
  }
  for (const pad of [video(pairs[0]), rest()]) if (recs.length < 2 && !recs.some(({ type }) => type === pad.type)) recs.push(pad);
  for (const pad of [rest(), video(pairs[1] ?? pairs[0])]) if (recs.length < 2 && !recs.some(({ text }) => text === pad.text)) recs.push(pad);
  return { recs, repaired };
}

/**
 * raw: the model's text. marks: the marks sent to the model. facts: context.facts.
 * Returns {items (meaning/chunks, ≤3), pool, recommendations, repairs}; throws {code:'invalid_json'} on a broken answer.
 */
function parseAndEnforce(raw, marks, facts = [], opts = {}) {
  const json = parseAnswer(raw);
  const factList = (Array.isArray(facts) ? facts : []).map((fact) => clip(fact, LIMITS.fact)).filter(Boolean);
  const byId = new Map((marks || []).filter((mark) => hasText(mark) && !flaggedMark(mark)).map((mark) => [markId(mark), mark]));
  const repairs = { droppedItems: 0, droppedPool: 0, recommendations: 0 };

  const used = new Set();
  const items = [];
  for (const entry of json.items) {
    const id = Number(entry?.mark_id);
    const term = clip(entry?.term, LIMITS.itemTerm);
    const meaning = clip(entry?.meaning, LIMITS.meaning).replace(/!/g, '.');
    // Recognition errors are the server's business: an «unclear» (or unknown kind) from the model is dropped.
    if (!entry || typeof entry !== 'object' || !byId.has(id) || used.has(id) || !KINDS.has(entry.kind) || !meaning) {
      repairs.droppedItems++;
      continue;
    }
    used.add(id);
    const item = { mark_id: id, kind: entry.kind, term, meaning };
    const example = clip(entry.example, LIMITS.example);
    if (example) item.example = example;
    items.push(item);
  }
  if (items.length > LIMITS.items) repairs.droppedItems += items.length - LIMITS.items;

  const { termNorm } = require('./pool');
  const seenTerms = new Set();
  const pool = [];
  for (const entry of Array.isArray(json.pool) ? json.pool : []) {
    const id = Number(entry?.mark_id);
    const term = clip(entry?.term, LIMITS.itemTerm);
    const key = id + ' ' + termNorm(term);
    if (!byId.has(id) || !term || !termNorm(term) || seenTerms.has(key)) {
      repairs.droppedPool++;
      continue;
    }
    seenTerms.add(key);
    pool.push({ mark_id: id, term });
  }

  const { recs, repaired } = recommendations(json.recommendations, factList, opts);
  repairs.recommendations = repaired;
  return { items: items.slice(0, LIMITS.items), pool, recommendations: recs, repairs };
}

function plural(n, [one, few, many]) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const hours = (value) => {
  const rounded = Math.round((Number(value) || 0) * 10) / 10;
  return rounded > 0 ? String(rounded).replace('.', ',') : '';
};

// «за два месяца ты возвращался к X в 21 разный день / в 2 разных дня / в 5 разных днях».
function returnsFact(name, days) {
  return `за два месяца ты возвращался к ${clip(name, LIMITS.video)} в ${days} ${plural(days, ['разный день', 'разных дня', 'разных днях'])}`;
}

/**
 * stats: {channels:[{name, days}] sorted by days, weekVideoHours, weekReadingHours}.
 * Data-backed Russian phrases only; no «N дней без …» facts (a missed-days counter) and no pool size.
 * The weekly hours stay as data for the model; recommendations take their reasons from channel facts only.
 */
function buildFacts({ channels = [], weekVideoHours = 0, weekReadingHours = 0 } = {}) {
  const named = channels.filter(({ name, days }) => clip(name, LIMITS.video) && days >= 1);
  const facts = named.filter(({ days }) => days >= 2).slice(0, 3).map(({ name, days }) => returnsFact(name, days));
  const video = hours(weekVideoHours);
  const reading = hours(weekReadingHours);
  if (video && reading) facts.push(`за неделю ${video} ч видео и ${reading} ч чтения`);
  else if (video) facts.push(`за неделю ${video} ч видео`);
  else if (reading) facts.push(`за неделю ${reading} ч чтения`);
  return { facts, channels: named.slice(0, 3).map(({ name }) => clip(name, LIMITS.video)) };
}

async function askModel(system, user, signal, options = MODEL) {
  const router = require('../router');
  const { result } = await router.reviewMarks({ system, user, signal, ...options });
  return result;
}

// Ids the recognition check flags. Any failure is an empty list: the check never stops a review.
async function checkLines(marks, { ask = askModel, signal } = {}) {
  const input = buildCheckInput(marks);
  if (!input.ids.length) return [];
  try {
    return parseCheck(await ask(input.system, input.user, signal, CHECK), input.ids);
  } catch (error) {
    signal?.throwIfAborted();
    log.warn(`recognition check skipped (${error.code || error.name})`);
    return [];
  }
}

const unclearItem = (mark) => ({ mark_id: markId(mark), kind: 'unclear', term: '', meaning: UNCLEAR_MEANING });

/**
 * marks: review candidates, newest first. Recognition check, then the review call for the unflagged marks
 * (one retry with half of them on a broken answer). Flagged marks never reach the review: the newest one becomes
 * the single «переслушай» item after the explained ones (≤3 items in all).
 * Returns {items, pool, recommendations, repairs, sent, flagged, retried}. Shared by the route and the live runner.
 */
async function runModel(marks, context, { ask = askModel, signal } = {}) {
  const withText = (Array.isArray(marks) ? marks : []).filter(hasText);
  const known = withText.filter(flaggedMark);
  const bad = new Set(await checkLines(withText.filter((mark) => !flaggedMark(mark)), { ask, signal }));
  signal?.throwIfAborted();
  const flagged = withText.filter((mark) => flaggedMark(mark) || bad.has(markId(mark)));
  if (flagged.length) log.info(`recognition: ${known.length} by YouTube text, ${bad.size} by the check, of ${withText.length} marks`);
  const clean = withText.filter((mark) => !flagged.includes(mark));
  const options = { channels: context?.channels ?? [] };
  const finish = (answer, sent, retried) => {
    const explained = answer.items.slice(0, LIMITS.items - Math.min(LIMITS.unclear, flagged.length));
    const items = [...explained, ...flagged.slice(0, LIMITS.unclear).map(unclearItem)];
    return { ...answer, items, sent, flagged: flagged.map(markId), retried };
  };
  if (!clean.length) return finish(parseAndEnforce('{"items":[]}', [], context?.facts, options), [], false);

  let input = buildInput(clean, context);
  try {
    return finish(parseAndEnforce(await ask(input.system, input.user, signal), input.marks, context?.facts, options), input.marks, false);
  } catch (error) {
    if (error.code !== 'invalid_json') throw error;
    signal?.throwIfAborted();
    log.warn(`invalid answer for ${input.marks.length} marks; retrying with ${Math.ceil(input.marks.length / 2)}`);
  }
  input = buildInput(input.marks.slice(0, Math.ceil(input.marks.length / 2)), context);
  try {
    return finish(parseAndEnforce(await ask(input.system, input.user, signal), input.marks, context?.facts, options), input.marks, true);
  } catch (error) {
    if (error.code !== 'invalid_json') throw error;
    throw Object.assign(new Error('review_failed'), { code: 'review_failed', status: 502 });
  }
}

// ---------------------------------------------------------------- DB layer

function dayString(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DAY_MS = 86_400_000;

// Distinct English video days per channel over the last 60 days (shared with the journal).
function channelDays(now = Date.now(), limit = 3) {
  const { db } = require('./db');
  return db.prepare(`
    SELECT channel AS name, MAX(channel_id) AS id, COUNT(DISTINCT day) AS days FROM watch_log
    WHERE kind = 'video' AND lang = 'en' AND seconds > 0 AND day BETWEEN ? AND ? AND TRIM(COALESCE(channel, '')) <> ''
    GROUP BY channel ORDER BY days DESC, SUM(seconds) DESC, channel LIMIT ?
  `).all(dayString(now - 59 * DAY_MS), dayString(now), limit).map(({ name, id, days }) => ({ name, id: id || '', days: Number(days) }));
}

function buildContext(now = Date.now()) {
  const { db } = require('./db');
  const today = dayString(now);
  const channels = channelDays(now, 3);
  const week = db.prepare(`
    SELECT COALESCE(SUM(seconds) FILTER (WHERE kind = 'video'), 0) AS video,
      COALESCE(SUM(seconds) FILTER (WHERE kind = 'reading'), 0) AS reading
    FROM watch_log WHERE lang = 'en' AND day BETWEEN ? AND ?
  `).get(dayString(now - 6 * DAY_MS), today);
  // After a pause: English time exists, but none on the 3 days before today.
  const { last } = db.prepare("SELECT MAX(day) AS last FROM watch_log WHERE lang = 'en' AND seconds > 0 AND day < ?").get(today);
  const afterPause = !!last && last < dayString(now - 3 * DAY_MS);
  const { facts, channels: names } = buildFacts({
    channels: channels.map(({ name, days }) => ({ name, days: Number(days) })),
    weekVideoHours: week.video / 3600, weekReadingHours: week.reading / 3600,
  });
  // controlSceneDue: a boolean only, no counts or dates. The review itself never starts a conversation.
  return { facts, channels: names, conversationAllowed: false, afterPause, controlSceneDue: require('./repeat').controlSceneDue(now) };
}

function scene(mark) {
  return { url: mark.url || '', t: Number.isFinite(mark.t) ? mark.t : null, title: mark.title || '' };
}

function storedView(row) {
  return { id: row.id, created_at: row.created_at, ...JSON.parse(row.result), ms: row.ms };
}

let running = false;

async function runReview({ signal, ask = askModel, now = Date.now() } = {}) {
  if (running) return { error: 'review_running' };
  running = true;
  const started = Date.now();
  try {
    const { db } = require('./db');
    const pool = require('./pool');
    const rows = db.prepare('SELECT * FROM marks WHERE reviewed_at IS NULL ORDER BY id DESC').all();
    const picked = selectMarks(rows, now);
    if (!picked.stamp.length) return picked.waiting ? { waiting: true } : { empty: true };
    const stampOnly = db.prepare('UPDATE marks SET reviewed_at = ? WHERE id = ? AND reviewed_at IS NULL');
    if (!picked.model.length && !picked.extra.length && !picked.blind.length) {
      // Only a backlog older than 24 h or other languages: stamped without a review, nothing to show.
      const at = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const mark of picked.stamp) stampOnly.run(at, mark.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      log.info(`review: stamped ${picked.stamp.length} marks without a review (old ${picked.old.length})`);
      return picked.waiting ? { waiting: true } : { empty: true };
    }

    const context = buildContext(now);
    const answer = await runModel(picked.model, context, { ask, signal });
    signal?.throwIfAborted();

    const byId = new Map(rows.map((mark) => [mark.id, mark]));
    const items = answer.items.map((item) => {
      const mark = byId.get(item.mark_id);
      const view = { ...item, line: mark.text, next: mark.next || '', ...scene(mark) };
      if (item.kind !== 'unclear' && item.term) {
        const previous = pool.previousExample(item.term, mark.video_id || '');
        if (previous) view.previous = { context: previous.context ?? '', title: previous.title ?? '', url: previous.url ?? '', t: previous.t ?? null };
      }
      return view;
    });
    // Nothing is lost silently: every recent English mark with text and no item is a compact line.
    const itemIds = new Set(items.map(({ mark_id }) => mark_id));
    const poolTerm = new Map();
    for (const { mark_id: id, term } of answer.pool) if (!poolTerm.has(id)) poolTerm.set(id, term);
    const compact = [...picked.model, ...picked.extra].filter((mark) => !itemIds.has(mark.id)).map((mark) => ({
      mark_id: mark.id, line: mark.text, term: poolTerm.get(mark.id) || clip(mark.term, LIMITS.term), ...scene(mark),
    }));
    const sentById = new Map(answer.sent.map((mark) => [markId(mark), mark]));
    const createdAt = new Date().toISOString();
    const ms = Date.now() - started;
    const lm = require('../lmstudio');
    let poolAdded = 0;

    db.exec('BEGIN IMMEDIATE');
    let id;
    let result;
    let stampIds;
    try {
      ({ id } = db.prepare('INSERT INTO reviews (created_at, mark_ids, result, model, ms) VALUES (?, ?, ?, ?, ?) RETURNING id')
        .get(createdAt, '[]', '{}', answer.sent.length ? lm.state.tutorModel || lm.state.model || null : null, ms));
      // A mark picked without text that got its late text meanwhile waits for the next review.
      const stamp = db.prepare(`UPDATE marks SET reviewed_at = ?, review_id = ?
        WHERE id = ? AND reviewed_at IS NULL AND (? = 1 OR COALESCE(TRIM(text), '') = '')`);
      const stamped = new Set();
      for (const mark of picked.stamp) {
        if (stamp.run(createdAt, id, mark.id, hasText(mark) ? 1 : 0).changes) stamped.add(mark.id);
      }
      stampIds = picked.stamp.map(({ id: markIdValue }) => markIdValue).filter((value) => stamped.has(value));
      const blind = picked.blind.filter((mark) => stamped.has(mark.id)).map((mark) => ({ mark_id: mark.id, ...scene(mark) }));
      result = { items, compact, blind, recommendations: answer.recommendations };
      db.prepare('UPDATE reviews SET mark_ids = ?, result = ? WHERE id = ?').run(JSON.stringify(stampIds), JSON.stringify(result), id);

      const active = db.prepare('SELECT 1 FROM pool WHERE term_norm = ? AND retired_at IS NULL');
      const terms = [...answer.items.filter(({ kind }) => kind !== 'unclear'), ...answer.pool];
      for (const { mark_id: termMark, term } of terms) {
        const mark = sentById.get(termMark);
        if (!mark || !term) continue;
        const entry = { term, context: mark.text, videoId: mark.video_id || null, url: mark.url || null, t: Number.isFinite(mark.t) ? mark.t : null, markId: termMark };
        // A pool failure must not lose the review.
        db.exec('SAVEPOINT review_pool');
        try {
          // An active term keeps its seen/retired state; only this scene is remembered for «Раньше».
          if (active.get(pool.termNorm(term))) pool.addExample(entry);
          else {
            pool.add({ ...entry, source: mark.source, origin: 'review' });
            poolAdded++;
          }
          db.exec('RELEASE review_pool');
        } catch (error) {
          db.exec('ROLLBACK TO review_pool');
          db.exec('RELEASE review_pool');
          log.warn(`pool.add failed for mark ${termMark} (${error.code || error.name})`);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    log.info(`review ${id}: stamped=${stampIds.length} old=${picked.old.length} sent=${answer.sent.length} items=${items.length} ` +
      `compact=${compact.length} blind=${result.blind.length} pool=${poolAdded} flagged=${answer.flagged.length} ` +
      `retried=${answer.retried} repairs=${JSON.stringify(answer.repairs)} ms=${ms}`);
    return { id, created_at: createdAt, ...result, ms };
  } finally {
    running = false;
  }
}

function lastReview() {
  const { db } = require('./db');
  const row = db.prepare('SELECT * FROM reviews ORDER BY id DESC LIMIT 1').get();
  return row ? storedView(row) : { none: true };
}

const STATUS = { review_running: 409, review_failed: 502, local_unavailable: 503, local_busy: 503 };

const router = express.Router();

router.post('/run', async (req, res) => {
  const started = Date.now();
  try {
    const out = await runReview({ signal: req.modelSignal });
    if (req.modelSignal?.aborted) return;
    if (out.error) return res.status(STATUS[out.error]).json(out);
    res.json(out);
  } catch (error) {
    if (req.modelSignal?.aborted) {
      log.info(`review aborted after ${Date.now() - started} ms`);
      return;
    }
    const code = STATUS[error.code] ? error.code : 'review_failed';
    log.warn(`review failed: ${code}${error.code && error.code !== code ? ' (' + error.code + ')' : ''} after ${Date.now() - started} ms`);
    res.status(STATUS[code]).json({ error: code });
  }
});

router.get('/last', (_req, res) => res.json(lastReview()));

module.exports = {
  router, runReview, runModel, lastReview, buildContext, channelDays, checkLines,
  selectMarks, buildInput, buildCheckInput, parseCheck, parseAndEnforce, buildFacts, returnsFact, isSuspect, overlap, dayString,
  LIMITS, MODEL, CHECK,
};
