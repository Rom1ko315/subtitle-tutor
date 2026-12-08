'use strict';
// Route text work locally and keep Claude opt-in for tutor and legacy learning tasks.
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const lm = require('./lmstudio');
const claude = require('./claude');
const prompts = require('./prompts');
const { checkOne, suspects } = require('./translate-check');
const { normalizeSegments, segmentByScript, detectLang } = require('./lang');
const adapt = require('./learning/adapt');
const passive = require('./learning/passive');
const recheck = require('./learning/recheck');
const diag = require('./diag');
const conversationCore = require('./conversation');
const log = require('./log').logger('router');

const VIDEOS_FILE = path.join(require('./paths').dataDir(), 'videos.json');
let videos = {};
try {
  videos = JSON.parse(fs.readFileSync(VIDEOS_FILE, 'utf8'));
} catch {}
let saveTimer = null;
function saveVideos() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(VIDEOS_FILE, JSON.stringify(videos), () => {}), 1000);
}
function video(id) {
  if (!videos[id]) videos[id] = { summary: '', summarizedUntil: 0, summaryVersion: 0, summarySent: 0, notes: [], history: [] };
  return videos[id];
}

// Externally provided by resources.js: returns a reason string when local tasks must not run.
let resourceGuard = () => null;
function setResourceGuard(fn) {
  resourceGuard = fn;
}

// Serialize work per video so two Claude calls never --resume the same session at once.
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  const release = () => { if (locks.get(key) === next) locks.delete(key); };
  next.then(release, release);
  return next;
}

// Tasks that need judgement go to Claude unless routed otherwise (level evaluation, test summary, profile notes).
const CLAUDE_TASKS = ['evaluate', 'summary', 'insight'];
const LOCAL_ONLY_TASKS = new Set(['translate', 'cleanup', 'segment', 'dictionary', 'summarize', 'review-marks', 'review-check', 'conversation']);
const TUTOR_TASKS = new Set(['chat', 'review']);

function allowsClaude(task, config) {
  if (config.claudeEnabled !== true || LOCAL_ONLY_TASKS.has(task)) return false;
  return !TUTOR_TASKS.has(task) || config.tutorProvider === 'claude';
}

function wantedProvider(task) {
  const s = settings.get();
  if (!allowsClaude(task, s)) return 'local';
  if (TUTOR_TASKS.has(task)) return 'claude';
  if (s.profile === 'economy') return 'claude';
  if (s.allLocal) return 'local';
  return (s.routing && s.routing[task]) || (CLAUDE_TASKS.includes(task) ? 'claude' : 'local');
}

function localBlockReason() {
  const s = settings.get();
  if (s.profile === 'economy') return 'economy_profile';
  const r = resourceGuard();
  if (r) return r;
  if (lm.state.reachable === false) return 'local_unavailable';
  return null;
}

function localStatus() {
  return {
    reachable: lm.state.reachable,
    loaded: lm.state.loaded,
    loading: lm.state.loading,
    model: lm.state.model,
    textModel: lm.state.textModel,
    tutorModel: lm.state.tutorModel,
    loadedModel: lm.state.loadedModel,
    loadedModels: lm.state.loadedModels,
    blocked: localBlockReason(),
    error: lm.state.lastError,
  };
}

async function gemma(system, user, opts = {}) {
  const messages = [{ role: 'system', content: system }];
  if (opts.history) messages.push(...opts.history);
  messages.push({ role: 'user', content: user });
  const r = await lm.chat(messages, opts);
  return r.text;
}

/**
 * Generic runner. impl = {local: async () => result, claude: async () => result, cheap?: () => result}
 * Returns {result, provider, fallback}.
 */
async function run(task, impl, signal) {
  const t0 = Date.now();
  try {
    const out = await runProviders(task, impl, signal);
    diag.noteRequest(task, { ok: true, ms: Date.now() - t0, provider: out.provider });
    return out;
  } catch (e) {
    if (!signal?.aborted) diag.noteRequest(task, { ok: false, code: e.code || 'error', ms: Date.now() - t0 });
    throw e;
  }
}

async function runProviders(task, impl, signal) {
  signal?.throwIfAborted();
  const wanted = wantedProvider(task);
  const claudeAllowed = allowsClaude(task, settings.get());
  const block = localBlockReason();
  let order;
  if (wanted === 'local') {
    order = block ? [] : ['local'];
    if (impl.cheap) order.push('cheap');
    else if (claudeAllowed) order.push('claude');
  } else {
    order = ['claude'];
    if (!block) order.push('local');
    if (impl.cheap) order.push('cheap');
  }

  const errors = block ? [block] : [];
  let localError;
  for (let i = 0; i < order.length; i++) {
    const provider = order[i];
    try {
      if (provider === 'cheap' && localError && localError.code !== 'local_unavailable') continue;
      const fn = provider === 'local' ? impl.local : provider === 'claude' ? impl.claude : impl.cheap;
      if (!fn) continue;
      // Known-missing CLI: skip straight to the next option instead of waiting for a spawn error.
      if (provider === 'claude' && !claude.usable() && i < order.length - 1) {
        errors.push('claude: ' + (claude.state.lastError || 'unavailable'));
        continue;
      }
      const result = await fn();
      signal?.throwIfAborted();
      const fallback = i === 0 && !(wanted === 'local' && block) ? null : wanted === 'local' ? block || 'local_failed' : 'claude_unavailable';
      if (fallback) log.info(`${task}: ${provider} (wanted ${wanted}; ${fallback}; ${errors.join(' | ')})`);
      return { result, provider: provider === 'local' ? 'gemma' : provider === 'cheap' ? 'rules' : 'claude', fallback, errors };
    } catch (e) {
      signal?.throwIfAborted();
      if (provider === 'local') {
        localError = e;
        if (e.code === 'local_busy') {
          throw Object.assign(new Error('local_busy', { cause: e }), { code: 'local_busy', status: 503 });
        }
      }
      errors.push(`${provider}: ${e.message}`);
      log.warn(`${task} via ${provider} failed: ${e.message}`);
    }
  }
  const unavailable = block || localError?.code === 'local_unavailable';
  const code = unavailable ? 'local_unavailable' : 'local_failed';
  const detail = localError?.message || errors.join(' | ');
  const reason = block && block !== code ? block : undefined; // low_memory, economy_profile
  const freeRamGb = block === 'low_memory' ? Math.round((require('os').freemem() / 1024 ** 3) * 10) / 10 : undefined;
  throw Object.assign(new Error(code), { code, detail, reason, freeRamGb, status: unavailable ? 503 : 502 });
}

// ---------------- tasks ----------------

async function translate({ text, from, to, signal }) {
  from = from || detectLang(text);
  to = to || (from === 'ru' ? 'en' : 'ru');
  const sys = prompts.local.translate(from, to);
  return run('translate', {
    local: () => gemma(sys, text, { maxTokens: 300, temperature: 0, signal }),
    claude: () => claude.oneShot(sys, text),
  }, signal);
}

const TRANSLATE_TIMEOUT_MS = 20_000;

function translationRetryBudget(started, signal) {
  const now = performance.now();
  // Leave time to send the answer before the overlay's 28 s request timeout.
  const deadline = Math.min(now + 8000, started + 26_000);
  const budgetSignal = AbortSignal.timeout(Math.max(0, Math.ceil(deadline - now)));
  return { deadline, budgetSignal, retrySignal: signal ? AbortSignal.any([signal, budgetSignal]) : budgetSignal };
}

// Translate subtitle lines in one numbered window, with bounded retries for suspect answers.
async function translateLines({ lines, before = [], after = [], known = [], from, to, signal }) {
  const started = performance.now();
  const sys = prompts.local.translateLines(from, to);
  const ask = (targets, earlier, later, timeoutMs, modelSignal) => {
    const input = [...earlier, ...targets, ...later]
      .map((line, i) => `${i + 1}. ${line.replace(/\s+/g, ' ').trim()}`).join('\n');
    const parse = (out) => {
      const translations = targets.map(() => '');
      for (const row of String(out).split('\n')) {
        const m = row.match(/^\s*(\d+)[.)]\s*(.*)$/);
        if (!m) continue;
        const i = Number(m[1]) - 1 - earlier.length;
        if (i >= 0 && i < translations.length && m[2].trim()) translations[i] = m[2].trim();
      }
      return translations;
    };
    return run('translate', {
      local: async () => parse(await gemma(sys, input, {
        maxTokens: Math.min(1500, 60 + input.length * 2), temperature: 0, timeoutMs, signal: modelSignal, allowEmpty: true,
      })),
      claude: async () => parse(await claude.oneShot(sys, input)),
    }, signal);
  };

  const { result, provider, fallback } = await ask(lines, before, after, TRANSLATE_TIMEOUT_MS, signal);
  for (let i = 0; i < lines.length; i++) if (known[i]) result[i] = known[i];
  const retry = suspects(lines, result, from, to, { known });
  if (!retry.length) return { result, provider, fallback, unsure: [] };

  const candidates = result.slice();
  for (const i of retry) candidates[i] = '';
  const hardFailures = new Set(suspects(lines, result, from, to, { known, ignoreNumbers: true }));
  const retryOrder = retry.toSorted((a, b) => Number(hardFailures.has(b)) - Number(hardFailures.has(a)));
  const { deadline, budgetSignal, retrySignal } = translationRetryBudget(started, signal);
  let attempts = 0;
  let retryFailed = false;
  for (const i of retryOrder.slice(0, 3)) {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0 || retrySignal.aborted) break;
    const previous = i === 0 ? before.slice(-1) : [lines[i - 1]];
    const next = i + 1 < lines.length ? [lines[i + 1]] : after.slice(0, 1);
    attempts++;
    try {
      const { result: [translation] } = await ask([lines[i]], previous, next, remaining, retrySignal);
      const reason = checkOne(lines[i], translation, from, to);
      if (!reason || reason === 'numbers') candidates[i] = translation;
    } catch {
      retryFailed = true;
      break;
    }
  }
  if ((!retryFailed && attempts === 3) || budgetSignal.aborted || performance.now() >= deadline) {
    for (const i of retry) {
      if (!candidates[i] && !hardFailures.has(i)) candidates[i] = result[i];
    }
  }
  const rejected = new Set(suspects(lines, candidates, from, to, { known, ignoreNumbers: true }));
  const unsure = retry.filter((i) => rejected.has(i));
  for (const i of retry) if (!rejected.has(i)) result[i] = candidates[i];
  return { result, provider, fallback, unsure };
}

async function translateSentence({ text, from, to, title, channel, before = [], after = [], signal }) {
  const started = performance.now();
  const sys = prompts.local.translateSentence(from, to);
  const normalize = (value = '') => value.replace(/\s+/g, ' ').trim();
  const source = normalize(text);
  const video = [normalize(channel), normalize(title)].filter(Boolean).join(' — ');
  const earlier = before.length
    ? ['Earlier:', ...before.map((line) => `- ${normalize(line.text)} => ${normalize(line.translation)}`)]
    : [];
  const target = `Translate: ${source}`;
  const ask = (context, timeoutMs, modelSignal) => {
    const user = [...context, target].join('\n');
    return run('translate', {
      local: async () => (await gemma(sys, user, {
        maxTokens: Math.min(600, 60 + 2 * source.length), temperature: 0, timeoutMs, signal: modelSignal, allowEmpty: true,
      })).trim(),
      claude: async () => (await claude.oneShot(sys, user)).trim(),
    }, signal);
  };

  const includeNext = settings.get().translation?.sentenceNext === true;
  const context = [
    ...(video ? [`Video: ${video}`] : []),
    ...earlier,
    ...(includeNext && after.length ? ['Next:', ...after.map((line) => `- ${normalize(line)}`)] : []),
  ];
  let { result, provider, fallback } = await ask(context, TRANSLATE_TIMEOUT_MS, signal);
  let unsure = !!checkOne(source, result, from, to);
  if (unsure) {
    const { deadline, retrySignal } = translationRetryBudget(started, signal);
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining > 0 && !retrySignal.aborted) {
      try {
        ({ result, provider, fallback } = await ask(earlier, remaining, retrySignal));
        unsure = !!checkOne(source, result, from, to);
      } catch {
        signal?.throwIfAborted();
      }
    }
  }
  return { result, provider, fallback, unsure };
}

// lines: [{start, text}] -> [{start, text}]
async function cleanup({ lines, signal }) {
  const input = lines.map((l) => `[${Number(l.start).toFixed(1)}] ${l.text}`).join('\n');
  const parse = (out) => {
    const res = [];
    for (const row of String(out).split('\n')) {
      const m = row.match(/^\s*\[(\d+(?:\.\d+)?)\]\s*(.*)$/);
      if (m && m[2].trim()) res.push({ start: Number(m[1]), text: m[2].trim() });
    }
    return res.length ? res : lines;
  };
  const sys = prompts.local.cleanup();
  return run('cleanup', {
    local: async () => parse(await gemma(sys, input, { maxTokens: Math.min(1500, 40 + input.length), temperature: 0, timeoutMs: 20000, signal })),
    claude: async () => parse(await claude.oneShot(sys, input)),
    cheap: () => lines,
  }, signal);
}

async function segment({ text, nativeLang, signal }) {
  const sys = prompts.local.segment();
  const toSegs = (out) => {
    const j = claude.parseJsonLoose(out);
    const segs = normalizeSegments(Array.isArray(j) ? j : null, nativeLang);
    if (!segs.length) throw new Error('bad segmentation output: ' + String(out).slice(0, 160));
    return segs;
  };
  return run('segment', {
    local: async () => toSegs(await gemma(sys, text, { maxTokens: 600, temperature: 0, signal })),
    claude: async () => toSegs(await claude.oneShot(sys, text)),
    cheap: () => segmentByScript(text, nativeLang),
  }, signal);
}

async function dictionary({ word, context, nativeLang = 'ru', targetLang = 'en', signal }) {
  const sys = prompts.local.dictionary(nativeLang, targetLang) + adapt.dictionaryHint(targetLang, nativeLang);
  const user = `Word: ${word}\nContext: ${context || '-'}`;
  const parse = (out) => {
    const j = claude.parseJsonLoose(out);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('bad dictionary output');
    return j;
  };
  return run('dictionary', {
    local: async () => parse(await gemma(sys, user, { maxTokens: 250, temperature: 0, signal })),
    claude: async () => parse(await claude.oneShot(sys, user, { json: true })),
  }, signal);
}

// Rolling summary of the watched part (context compression). Runs in the background.
async function summarize({ videoId, lines, videoLang, nativeLang = 'ru', signal }) {
  const v = video(videoId);
  const fresh = (lines || []).filter((l) => l.start >= v.summarizedUntil);
  if (!fresh.length) return { result: v.summary, provider: null };
  const text = fresh.map((l) => `[${prompts.formatTime(l.start)}] ${l.text}`).join('\n').slice(-12000);
  const user = (v.summary ? `Previous summary: ${v.summary}\n\nNew transcript:\n` : 'Transcript:\n') + text;
  const sys = prompts.local.summarize(nativeLang);
  const r = await run('summarize', {
    local: () => gemma(sys, user, { maxTokens: 260, temperature: 0.2, timeoutMs: 30000, signal }),
    claude: () => claude.oneShot(sys, user),
  }, signal);
  v.summary = String(r.result || '').trim().slice(0, 1500);
  v.summarizedUntil = Math.max(v.summarizedUntil, fresh[fresh.length - 1].end || fresh[fresh.length - 1].start);
  v.summaryVersion++;
  saveVideos();
  return r;
}

function sanitizeActions(actions) {
  const ok = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    if (!a || typeof a !== 'object') continue;
    const t = a.type;
    if (t === 'seek_relative' && isFinite(a.seconds)) ok.push({ type: t, seconds: Math.max(-600, Math.min(600, Number(a.seconds))) });
    else if (t === 'seek_to' && isFinite(a.time ?? a.seconds)) ok.push({ type: t, time: Math.max(0, Number(a.time ?? a.seconds)) });
    else if (t === 'set_rate' && isFinite(a.rate)) ok.push({ type: t, rate: Math.max(0.25, Math.min(2, Number(a.rate))) });
    else if (['pause', 'play', 'replay_line', 'open_assessment'].includes(t)) ok.push({ type: t });
  }
  return ok;
}

// JSON tasks of the learning module: runner(task, system, user) -> parsed object (+ _provider).
async function learningTask(task, system, user, signal) {
  const parse = (out) => {
    const j = claude.parseJsonLoose(out);
    if (!j || typeof j !== 'object') throw new Error(`bad ${task} output: ${String(out).slice(0, 160)}`);
    return j;
  };
  const r = await run(task, {
    local: async () => parse(await gemma(system, user, { role: TUTOR_TASKS.has(task) ? 'tutor' : 'text', maxTokens: 600, temperature: 0.2, timeoutMs: 40000, signal })),
    claude: async () => parse(await claude.oneShot(system, user, { json: true })),
  }, signal);
  return { ...r.result, _provider: r.provider };
}

const REASSESS_RE = /переоцени|(провер|определ|оцени)\w*\s+(мой\s+|мне\s+)?уровень|re-?assess|(check|test)\s+my\s+level/i;

// Level-related hint for Claude in the per-message context (not in the system prompt: keeps the cache warm).
function levelNote(target) {
  try {
    const r = recheck.evaluate(target);
    if (r.passiveChange) {
      recheck.markOffer(target, 'change', 'seen');
      return `Learner's level was just updated from their progress (${r.passiveChange.changes.map((c) => `${c.skill} ${c.from}→${c.to}`).join(', ')}). Briefly congratulate them in passing.`;
    }
    if (r.offer) {
      recheck.markOffer(target, 'recheck', 'shown');
      return `Level check: recent answers suggest the level in the profile is off (${r.offer.reason}). At a natural moment offer a 5-minute check, e.g. "${r.offer.text}". If they agree, add action {"type":"open_assessment"}.`;
    }
    if (r.due && !r.dueNoted) {
      recheck.markOffer(target, 'due', 'noted');
      return `Scheduled level check is due (${r.due.reason === 'timer' ? `${r.due.weeks} weeks` : `${r.due.hours} practice hours`} since the last one). At a natural moment offer a short 5-minute check of ${r.due.skills.join(', ')}. If they agree, add action {"type":"open_assessment"}.`;
    }
  } catch (e) {
    log.warn('levelNote: ' + e.message);
  }
  return null;
}

// Makes sure `say` is a list of language-tagged fragments (Claude usually tags them itself).
async function finalizeReply(reply, nativeLang, signal) {
  reply = reply && typeof reply === 'object' ? reply : { say: String(reply || ''), show: String(reply || '') };
  let say = reply.say;
  let segmentedBy = 'model';
  const tagged = Array.isArray(say) && say.every((s) => s && typeof s === 'object' && (s.lang === 'ru' || s.lang === 'en'));
  if (!tagged) {
    const text = Array.isArray(say) ? say.map((s) => (typeof s === 'string' ? s : s && s.text) || '').join(' ') : String(say || reply.show || '');
    try {
      const r = await segment({ text, nativeLang, signal });
      say = r.result;
      segmentedBy = r.provider;
    } catch {
      signal?.throwIfAborted();
      say = segmentByScript(text, nativeLang);
      segmentedBy = 'rules';
    }
  }
  say = normalizeSegments(say, nativeLang);
  const show = String(reply.show || say.map((s) => s.text).join(' ')).trim();
  return { say, show, actions: sanitizeActions(reply.actions), segmentedBy };
}

function pushHistory(v, role, text) {
  v.history.push({ role, text: String(text).slice(0, 2000), at: Date.now() });
  if (v.history.length > 40) v.history.splice(0, v.history.length - 40);
  saveVideos();
}

function addNote(v, note) {
  v.notes.push(note);
  if (v.notes.length > 12) v.notes.splice(0, v.notes.length - 12);
  saveVideos();
}

function claudeExtras(v, videoId) {
  const extra = { notes: v.notes.slice() };
  // Send the summary on the first message of a session or when it changed since the last time.
  if (v.summary && (v.summaryVersion !== v.summarySent || !claude.hasSession(videoId))) extra.summary = v.summary;
  return extra;
}

function gemmaHistory(v) {
  return v.history.slice(-12).map((h) => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.text }));
}

function tutorPrompt(req) {
  const features = settings.get().features;
  const profile = features.evalTracking ? adapt.promptBlock(req.targetLang, req.nativeLang) : '';
  return prompts.tutorSystemPrompt(req.nativeLang, req.targetLang, profile, features);
}

async function gemmaConversation(req, v, instruction) {
  const sys = tutorPrompt(req) + '\nOutput ONLY the JSON object.';
  const user = prompts.contextBlock(req, { summary: v.summary }) + '\n\n' + instruction;
  const out = await gemma(sys, user, { role: 'tutor', history: gemmaHistory(v), maxTokens: 700, temperature: 0.5, timeoutMs: 30000, signal: req.signal });
  return claude.parseReply(out);
}

async function conversation(req, task) {
  const videoId = req.videoId || 'default';
  return withLock(videoId, async () => {
    const v = video(videoId);
    const { assessment, evalTracking, recheck: recheckEnabled } = settings.get().features;
    const sys = tutorPrompt(req);
    const t0 = Date.now();
    const instruction = task === 'review'
      ? 'Give a brief review of the requested material, with at most three points and no playback actions.\n\n' + prompts.userBlock(req)
      : prompts.userBlock(req);
    const r = await run(task, {
      claude: async () => {
        const extra = claudeExtras(v, videoId);
        const note = task === 'chat' && evalTracking && assessment && recheckEnabled && levelNote(req.targetLang);
        if (note) extra.notes.push(note);
        const msg = prompts.contextBlock(req, extra) + '\n\n' + instruction;
        const res = await claude.ask(videoId, sys, msg);
        v.notes = [];
        if (extra.summary) v.summarySent = v.summaryVersion;
        return res.reply;
      },
      local: () => gemmaConversation(req, v, instruction),
    }, req.signal);
    const out = await finalizeReply(r.result, req.nativeLang, req.signal);
    req.signal?.throwIfAborted();
    if (!assessment) out.actions = out.actions.filter((a) => a.type !== 'open_assessment');
    if (task === 'review') out.actions = [];
    else if (evalTracking && assessment && REASSESS_RE.test(req.message) && !out.actions.some((a) => a.type === 'open_assessment')) out.actions.push({ type: 'open_assessment' });
    pushHistory(v, 'user', req.message);
    pushHistory(v, 'assistant', out.show);
    if (r.provider === 'gemma') addNote(v, `User: "${req.message}" -> local assistant replied: "${out.show.slice(0, 300)}"`);
    if (evalTracking) {
      try {
        passive.noteUtterance(videoId, { target: req.targetLang, native: req.nativeLang, text: req.message, voice: !!req.voice });
        passive.recordEval(req.targetLang, r.result?.eval, { videoId });
      } catch (e) {
        log.warn('passive: ' + e.message);
      }
    }
    return { ...out, provider: r.provider, fallback: r.fallback, ms: Date.now() - t0, summarizedUntil: v.summarizedUntil };
  });
}

// Structured review of marks (learning/review.js): local model only, raw text back; the caller validates.
// Own task name: the legacy chat-style 'review' keeps its tutor routing and diag stats.
// An empty answer comes back as '' so the caller can retry it like broken JSON.
// task: 'review-marks' (the review) or 'review-check' (the recognition check before it).
function reviewMarks({ system, user, signal, task = 'review-marks', role = 'tutor', maxTokens = 900, temperature = 0, timeoutMs = 60000 }) {
  if (task !== 'review-marks' && task !== 'review-check') throw new Error('unknown review task');
  return run(task, {
    local: () => gemma(system, user, { role, maxTokens, temperature, timeoutMs, signal, allowEmpty: true }),
  }, signal);
}

// Free conversation (conversation.js): local tutor model only, nothing stored, no per-video lock.
async function converse(req) {
  const t0 = Date.now();
  const out = await run('conversation', {
    local: () => conversationCore.converse(req, (messages, options) => lm.chat(messages, options).then((r) => r.text)),
  }, req.signal);
  return { ...out.result, ms: Date.now() - t0 };
}

const chat = (req) => conversation(req, 'chat');
const review = (req) => conversation(req, 'review');

// "Companion" mode: ask the user a question about the latest fragment.
async function proactive(req) {
  const videoId = req.videoId || 'default';
  return withLock(videoId, async () => {
    const v = video(videoId);
    const t0 = Date.now();
    const r = await run('proactive', {
      local: async () => {
        const sys = prompts.local.proactive(req.nativeLang, req.targetLang) + adapt.shortHint(req.targetLang, req.nativeLang);
        const user = prompts.contextBlock(req, { summary: v.summary });
        return claude.parseReply(await gemma(sys, user, { maxTokens: 200, temperature: 0.7, signal: req.signal }));
      },
      claude: async () => {
        const extra = claudeExtras(v, videoId);
        const msg = prompts.contextBlock(req, extra) + '\n\n' + prompts.proactiveInstruction(req);
        const res = await claude.ask(videoId, tutorPrompt(req), msg);
        v.notes = [];
        return res.reply;
      },
    }, req.signal);
    const out = await finalizeReply(r.result, req.nativeLang, req.signal);
    req.signal?.throwIfAborted();
    out.actions = []; // a question never moves the video by itself
    pushHistory(v, 'assistant', out.show);
    if (r.provider !== 'claude') addNote(v, `Local assistant asked the user: "${out.show.slice(0, 300)}"`);
    return { ...out, provider: r.provider, fallback: r.fallback, ms: Date.now() - t0 };
  });
}

function reset(videoId) {
  delete videos[videoId];
  saveVideos();
  return claude.reset(videoId);
}

function videoInfo(videoId) {
  const v = videos[videoId];
  return v ? { summarizedUntil: v.summarizedUntil, hasSummary: !!v.summary, turns: v.history.length } : null;
}

module.exports = {
  translate, translateLines, translateSentence, cleanup, segment, dictionary, summarize, chat, review, proactive, reset, videoInfo,
  wantedProvider, localStatus, setResourceGuard, finalizeReply, learningTask, tutorPrompt, reviewMarks, converse,
};
