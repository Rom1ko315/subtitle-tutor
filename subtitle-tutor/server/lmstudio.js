'use strict';
// LM Studio client: OpenAI-compatible chat + model discovery (/api/v1/models) + load/unload via `lms`.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const os = require('os');
const diag = require('./diag');
const log = require('./log').logger('lmstudio');

const LOAD_RECORD = path.join(require('./paths').dataDir(), 'lmstudio-load.json');
const TUTOR_CONTEXT = 8192;

const state = {
  reachable: null,      // API answers
  model: null,          // resolved model key
  textModel: null,
  tutorModel: null,
  loadedModel: null,
  loadedModels: [],
  loaded: false,        // our model is loaded
  loading: false,
  loadedConfig: null,   // {context_length, flash_attention, ...} from LM Studio
  loadedBy: null,       // record of how *we* loaded it: {key, gpu, context}
  mismatch: null,       // {current, wanted} when loaded with other params
  lastError: null,
  lastOkAt: 0,
  lastUsed: 0,
  lastTokPerSec: null,
};

function cfg() {
  return settings.get().lmstudio;
}
function apiRoot() {
  return cfg().baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

const unavailable = (message) => Object.assign(new Error(message), { code: 'local_unavailable' });

async function fetchJson(url, opts = {}, timeoutMs = 5000, signal) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const requestSignal = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal;
    const r = await fetch(url, { ...opts, signal: requestSignal });
    const text = await r.text();
    requestSignal.throwIfAborted();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(j && j.error && (j.error.message || j.error)) || text.slice(0, 200)}`);
    if (j === null || typeof j !== 'object') throw new Error('LM Studio вернула некорректный JSON');
    return j;
  } catch (e) {
    signal?.throwIfAborted();
    if (ctrl.signal.aborted) {
      throw Object.assign(new Error(`LM Studio не ответила за ${timeoutMs} мс`), { code: 'lmstudio_timeout' });
    }
    if (e instanceof TypeError && e.message === 'fetch failed') throw unavailable(e.cause?.message || e.message);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// Returns downloaded models with their loaded instances.
async function listModels() {
  const j = await fetchJson(apiRoot() + '/api/v1/models');
  if (!Array.isArray(j.models)) throw new Error('LM Studio вернула некорректный список моделей');
  return j.models.map((m) => ({
    key: m.key,
    type: m.type,
    sizeBytes: m.size_bytes,
    loaded: (m.loaded_instances || []).length > 0,
    instances: m.loaded_instances || [],
    config: m.loaded_instances?.[0]?.config,
  }));
}

function pickModel(models, role = 'text') {
  const c = cfg();
  const llms = models.filter((m) => m.type === 'llm' || m.type === 'vlm');
  if (role === 'text' && c.model && c.model !== 'auto') return llms.find((m) => m.key === c.model) || null;
  const prefix = role === 'tutor' ? c.tutorModelMatch : c.modelMatch;
  const other = role === 'text' ? c.tutorModelMatch : c.model === 'auto' ? c.modelMatch : c.model;
  const match = (m) => prefix
    ? m.key.toLowerCase().includes(prefix.toLowerCase())
    : !other || !m.key.toLowerCase().includes(other.toLowerCase());
  return (
    llms.find((m) => m.loaded && match(m)) ||
    llms.filter(match).sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))[0] ||
    null
  );
}

function readLoadRecord() {
  try {
    return JSON.parse(fs.readFileSync(LOAD_RECORD, 'utf8'));
  } catch {
    return null;
  }
}

function wantedParams(key, tutorKey) {
  if (key === tutorKey) return null;
  const t = settings.readTuned();
  if (!t || !t.gemma || t.gemma.enabled === false) return null;
  if (t.gemma.model && t.gemma.model !== key) return null;
  return { gpu: t.gemma.gpu, context: t.gemma.context };
}

let sharedSelection = null;
const selectionKey = (c) => JSON.stringify([c.model, c.modelMatch, c.tutorModelMatch]);

function usesSharedModel(c) {
  if (sharedSelection === selectionKey(c)) return true;
  return (!c.model || c.model === 'auto') && !!c.modelMatch &&
    c.modelMatch.toLowerCase() === c.tutorModelMatch?.toLowerCase();
}

// Polls LM Studio state; cheap, called by the resource monitor.
async function discover() {
  try {
    const models = await listModels();
    const text = pickModel(models, 'text');
    const tutor = pickModel(models, 'tutor');
    const shared = !!text && text.key === tutor?.key;
    sharedSelection = shared ? selectionKey(cfg()) : null;
    const loaded = [text, tutor].filter((m) => m?.loaded);
    const m = loaded[0] || text || tutor;
    state.reachable = true;
    state.textModel = text?.key ?? null;
    state.tutorModel = tutor?.key ?? null;
    state.loadedModels = [...new Set(loaded.map(({ key }) => key))];
    state.loadedModel = state.loadedModels[0] ?? null;
    state.model = m ? m.key : null;
    state.loaded = !!(m && m.loaded);
    state.loadedConfig = m && m.config ? m.config : null;
    state.loadedBy = readLoadRecord();
    state.lastError = m ? null : 'В LM Studio нет LLM-моделей';
    // Mismatch: loaded with a context or GPU share different from tuned.json.
    state.mismatch = null;
    const want = text?.loaded && wantedParams(text.key, tutor?.key);
    if (want) {
      const ctx = state.loadedConfig && state.loadedConfig.context_length;
      const rec = state.loadedBy && state.loadedBy.key === state.model ? state.loadedBy : null;
      const gpuDiff = rec && Math.abs((rec.gpu ?? -1) - want.gpu) > 0.011;
      if ((ctx && ctx !== want.context) || gpuDiff || !rec) {
        state.mismatch = {
          current: { context: ctx || null, gpu: rec ? rec.gpu : null },
          wanted: want,
          reason: !rec ? 'loaded_externally' : 'different_params',
        };
        // Loaded by someone else but with our context: accept silently, GPU share is unknown but fine.
        if (!rec && ctx === want.context) state.mismatch = null;
      }
    }
    return { text, tutor, shared };
  } catch (e) {
    if (e.code !== 'local_unavailable' && e.code !== 'lmstudio_timeout') throw e;
    state.reachable = false;
    state.loaded = false;
    state.loadedModel = null;
    state.loadedModels = [];
    state.loadedConfig = null;
    state.mismatch = null;
    state.lastError = `LM Studio недоступна (${cfg().baseUrl}): ${e.message}`;
    return {};
  }
}

function runLms(args, timeoutMs = cfg().loadTimeoutMs ?? 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(settings.lmsPath(), args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => {
      reject(unavailable(`lms ${args[0]}: timeout after ${timeoutMs} ms`));
      p.kill();
    }, timeoutMs);
    p.on('error', (e) => {
      clearTimeout(t);
      reject(unavailable(e.code === 'ENOENT' ? 'CLI lms не найден (~/.lmstudio/bin/lms.exe). Запустите LM Studio хотя бы раз.' : e.message));
    });
    p.on('close', (code) => {
      clearTimeout(t);
      // Strip progress-bar escape codes from the output.
      const clean = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/Loading [^\n]*?%\s*\S?/g, '').trim();
      code === 0 ? resolve(clean) : reject(unavailable(`lms ${args[0]}: ${clean.slice(-400)}`));
    });
  });
}

// A switch, unload or autotune must wait for any active completion.
let modelLock = Promise.resolve();
function withModelLock(fn) {
  const result = modelLock.then(fn);
  modelLock = result.catch(() => {});
  return result;
}

let refreshPromise = null;
function refresh() {
  if (state.loading) return Promise.resolve(state);
  if (refreshPromise) return refreshPromise;
  refreshPromise = withModelLock(async () => {
    await discover();
    return state;
  }).finally(() => { refreshPromise = null; });
  return refreshPromise;
}

async function unloadModel(model, signal) {
  for (const { id } of model.instances) {
    signal?.throwIfAborted();
    await runLms(['unload', id || model.key]);
  }
  log.info(`unloaded ${model.key}`);
  diag.record('gemma', { action: 'unload', model: model.key, freeRamGb: Math.round(os.freemem() / 1024 ** 3 * 10) / 10 });
}

async function prepare(role, { force = false, manage = true, signal } = {}) {
  signal?.throwIfAborted();
  const models = await discover();
  signal?.throwIfAborted();
  if (!state.reachable) throw unavailable(state.lastError);
  const model = models[role];
  if (!model) throw unavailable(`Модель LM Studio для роли ${role} не найдена`);
  const other = models[role === 'text' ? 'tutor' : 'text'];
  const switchModel = other?.loaded && other.key !== model.key;
  const tutorParams = role === 'tutor' || models.shared;
  const context = model.config?.context_length;
  const reload = (force && !models.shared) ||
    (tutorParams && model.loaded && context != null && context !== TUTOR_CONTEXT);
  if (!manage) {
    if (!model.loaded || switchModel || reload) throw unavailable(`В LM Studio не загружена модель ${model.key} с нужными параметрами`);
    return model.key;
  }
  if (model.loaded && !switchModel && !reload) return model.key;

  state.loading = true;
  try {
    if (switchModel) await unloadModel(other, signal);
    if (model.loaded && !reload) return model.key;
    if (model.loaded) await unloadModel(model, signal);
    signal?.throwIfAborted();
    const want = tutorParams ? null : wantedParams(model.key, models.tutor?.key);
    const args = ['load', model.key, '-y'];
    if (want) args.push('--gpu', String(want.gpu), '-c', String(want.context));
    if (tutorParams) args.push('-c', String(TUTOR_CONTEXT));
    // No --ttl: the model lives while the server runs and is unloaded on shutdown (idle unload is optional).
    log.info('lms ' + args.join(' '));
    const t0 = Date.now();
    const freeBefore = Math.round(os.freemem() / 1024 ** 3 * 10) / 10;
    await runLms(args).catch((e) => {
      diag.record('gemma', { action: 'load_failed', model: model.key, error: String(e.message).slice(0, 300), freeRamGb: freeBefore });
      throw e;
    });
    if (!tutorParams) {
      fs.mkdirSync(path.dirname(LOAD_RECORD), { recursive: true });
      fs.writeFileSync(LOAD_RECORD, JSON.stringify({ key: model.key, gpu: want?.gpu ?? null, context: want?.context ?? null, loadedAt: new Date().toISOString() }, null, 2));
    }
    log.info(`model loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    diag.record('gemma', { action: 'load', model: model.key, args: args.slice(2).join(' '), sec: Math.round((Date.now() - t0) / 100) / 10, freeRamGbBefore: freeBefore, freeRamGb: Math.round(os.freemem() / 1024 ** 3 * 10) / 10 });
  } finally {
    // Refresh status after a partial switch without masking the original failure.
    await discover().catch((e) => { state.lastError = e.message; });
    state.loading = false;
  }
  return model.key;
}

function load({ role = 'text', force = false } = {}) {
  return withModelLock(async () => {
    await prepare(role, { force });
    state.lastUsed = Date.now();
    return state;
  });
}

function unload({ idleBefore } = {}) {
  return withModelLock(async () => {
    if (idleBefore !== undefined && state.lastUsed > idleBefore) return false;
    const { text, tutor } = await discover();
    const loaded = [text, tutor].filter((m) => m?.loaded);
    try {
      for (const model of new Map(loaded.map((m) => [m.key, m])).values()) await unloadModel(model);
    } finally {
      if (loaded.length) await discover();
    }
    return loaded.length > 0;
  });
}

function stripReasoning(text) {
  const thought = /^thought(?=\r?\n)[\s\S]*?\r?\n[ \t]*\r?\n([\s\S]*)$/;
  return String(text ?? '')
    .replace(thought, (whole, answer) => answer.trim() ? answer : whole)
    .replace(/<\|channel>\s*thought\b[\s\S]*?(?:<channel\|>|$)/gi, '')
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    .trim();
}

async function chat(messages, { role = 'text', maxTokens = 400, temperature = 0.3, timeoutMs, signal, allowEmpty = false } = {}) {
  const c = cfg();
  timeoutMs = timeoutMs || c.timeoutMs || 10000;
  signal?.throwIfAborted();
  const wait = new AbortController();
  const cancel = () => wait.abort(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = role === 'text' && !usesSharedModel(c) ? setTimeout(() => {
    if (!usesSharedModel(c)) {
      wait.abort(Object.assign(new Error('Text model wait exceeded the request timeout'), { code: 'local_busy' }));
    }
  }, timeoutMs) : null;

  // The caller can stop waiting, but an in-flight CLI command still owns the model lock.
  const work = withModelLock(async () => {
    const model = await prepare(role, { manage: c.manageLoading, signal: wait.signal });
    wait.signal.throwIfAborted();
    clearTimeout(timer);
    return complete(messages, { model, maxTokens, temperature, timeoutMs, signal, allowEmpty });
  });
  try {
    return await new Promise((resolve, reject) => {
      wait.signal.addEventListener('abort', () => reject(wait.signal.reason), { once: true });
      work.then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

async function complete(messages, { model, maxTokens, temperature, timeoutMs, signal, allowEmpty }) {
  const t0 = Date.now();
  state.lastUsed = Date.now();
  try {
    const j = await fetchJson(
      cfg().baseUrl.replace(/\/+$/, '') + '/chat/completions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          temperature,
          reasoning_effort: 'none', // Gemma 4 thinks by default; disabling makes it ~10x faster for these tasks
          stream: false,
        }),
      },
      timeoutMs,
      signal
    );
    const ms = Date.now() - t0;
    const message = j.choices?.[0]?.message;
    const text = stripReasoning(message?.content);
    if (!text && !(allowEmpty && message)) throw new Error('LM Studio вернула пустой ответ');
    const tokens = j.usage && j.usage.completion_tokens;
    if (tokens && ms > 0) state.lastTokPerSec = Math.round((tokens / ms) * 1000 * 10) / 10;
    state.lastOkAt = Date.now();
    state.lastError = null;
    state.lastUsed = Date.now();
    return { text, ms, tokens };
  } catch (e) {
    signal?.throwIfAborted();
    state.lastError = e.message;
    if (e.code === 'local_unavailable') state.reachable = false;
    throw e;
  }
}

module.exports = { state, refresh, chat, load, unload, listModels, pickModel, runLms, stripReasoning, withModelLock };
