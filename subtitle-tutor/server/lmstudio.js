'use strict';
// LM Studio client: OpenAI-compatible chat + model discovery (/api/v1/models) + load/unload via `lms`.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const log = require('./log').logger('lmstudio');

const LOAD_RECORD = path.join(require('./paths').dataDir(), 'lmstudio-load.json');

const state = {
  reachable: null,      // API answers
  model: null,          // resolved model key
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

async function fetchJson(url, opts = {}, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await r.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(j && j.error && (j.error.message || j.error)) || text.slice(0, 200)}`);
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`LM Studio не ответила за ${Math.round(timeoutMs / 1000)} с`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// Returns [{key, type, loaded: bool, config, sizeBytes}] — all downloaded models with load state.
async function listModels() {
  try {
    const j = await fetchJson(apiRoot() + '/api/v1/models');
    return (j.models || []).map((m) => ({
      key: m.key,
      type: m.type,
      sizeBytes: m.size_bytes,
      loaded: (m.loaded_instances || []).length > 0,
      instanceId: (m.loaded_instances || [])[0] && m.loaded_instances[0].id,
      config: (m.loaded_instances || [])[0] && m.loaded_instances[0].config,
    }));
  } catch (e) {
    // Older LM Studio: only the OpenAI endpoint (lists loaded models or all with JIT).
    const j = await fetchJson(cfg().baseUrl.replace(/\/+$/, '') + '/models');
    return (j.data || []).map((m) => ({ key: m.id, type: /embed/i.test(m.id) ? 'embedding' : 'llm', loaded: true }));
  }
}

function pickModel(models) {
  const c = cfg();
  const llms = models.filter((m) => m.type === 'llm' || m.type === 'vlm');
  if (c.model && c.model !== 'auto') return llms.find((m) => m.key === c.model) || { key: c.model, loaded: false };
  const match = (m) => !c.modelMatch || m.key.toLowerCase().includes(String(c.modelMatch).toLowerCase());
  return (
    llms.find((m) => m.loaded && match(m)) ||
    llms.filter(match).sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))[0] ||
    llms.find((m) => m.loaded) ||
    llms[0] ||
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

function wantedParams() {
  const t = settings.readTuned();
  if (!t || !t.gemma || t.gemma.enabled === false) return null;
  return { gpu: t.gemma.gpu, context: t.gemma.context };
}

// Polls LM Studio state; cheap, called by the resource monitor.
async function refresh() {
  try {
    const models = await listModels();
    const m = pickModel(models);
    state.reachable = true;
    state.model = m ? m.key : null;
    state.loaded = !!(m && m.loaded);
    state.loadedConfig = m && m.config ? m.config : null;
    state.loadedBy = readLoadRecord();
    state.lastError = m ? null : 'В LM Studio нет LLM-моделей';
    // Mismatch: loaded with a context or GPU share different from tuned.json.
    state.mismatch = null;
    const want = wantedParams();
    if (state.loaded && want) {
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
  } catch (e) {
    state.reachable = false;
    state.loaded = false;
    state.lastError = `LM Studio недоступна (${cfg().baseUrl}): ${e.message}`;
  }
  return state;
}

function runLms(args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(settings.lmsPath(), args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const t = setTimeout(() => {
      p.kill();
      reject(new Error('lms: timeout'));
    }, timeoutMs);
    p.on('error', (e) => {
      clearTimeout(t);
      reject(new Error(e.code === 'ENOENT' ? 'CLI lms не найден (~/.lmstudio/bin/lms.exe). Запустите LM Studio хотя бы раз.' : e.message));
    });
    p.on('close', (code) => {
      clearTimeout(t);
      // Strip progress-bar escape codes from the output.
      const clean = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/Loading [^\n]*?%\s*\S?/g, '').trim();
      code === 0 ? resolve(clean) : reject(new Error(`lms ${args[0]}: ${clean.slice(-400)}`));
    });
  });
}

let loadPromise = null;
// Loads the model with tuned params (GPU share, context, TTL). Dedupes concurrent calls.
function load({ force = false } = {}) {
  if (loadPromise) return loadPromise;
  const want = wantedParams();
  loadPromise = (async () => {
    await refresh();
    if (!state.reachable) throw new Error(state.lastError);
    if (!state.model) throw new Error('Модель для LM Studio не найдена');
    if (state.loaded && !force) return state;
    state.loading = true;
    if (state.loaded) await runLms(['unload', state.model]).catch((e) => log.warn(e.message));
    const args = ['load', state.model, '-y'];
    if (want) args.push('--gpu', String(want.gpu), '-c', String(want.context));
    const idle = cfg().idleUnloadMinutes;
    if (idle > 0) args.push('--ttl', String(Math.round(idle * 60)));
    log.info('lms ' + args.join(' '));
    const t0 = Date.now();
    await runLms(args);
    fs.mkdirSync(path.dirname(LOAD_RECORD), { recursive: true });
    fs.writeFileSync(LOAD_RECORD, JSON.stringify({ key: state.model, gpu: want ? want.gpu : null, context: want ? want.context : null, loadedAt: new Date().toISOString() }, null, 2));
    log.info(`model loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await refresh();
    return state;
  })().finally(() => {
    state.loading = false;
    loadPromise = null;
  });
  return loadPromise;
}

async function unload() {
  await refresh();
  if (!state.loaded || !state.model) return false;
  await runLms(['unload', state.model]);
  log.info(`unloaded ${state.model}`);
  await refresh();
  return true;
}

// Chat completion. Throws on timeout/unavailability so the router can fall back.
async function chat(messages, { maxTokens = 400, temperature = 0.3, timeoutMs } = {}) {
  const c = cfg();
  timeoutMs = timeoutMs || c.timeoutMs || 10000;
  if (state.reachable === null || !state.model) await refresh();
  if (!state.reachable) throw new Error(state.lastError || 'LM Studio недоступна');
  if (!state.loaded && c.manageLoading) {
    // Load in the background with tuned params; this request falls back if loading takes longer than the timeout.
    load().catch((e) => log.warn('load failed: ' + e.message));
    const deadline = Date.now() + timeoutMs;
    while (state.loading && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
    if (!state.loaded) throw new Error('Gemma загружается в память, запрос передан Claude');
  }
  const t0 = Date.now();
  state.lastUsed = Date.now();
  try {
    const j = await fetchJson(
      c.baseUrl.replace(/\/+$/, '') + '/chat/completions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: state.model,
          messages,
          max_tokens: maxTokens,
          temperature,
          reasoning_effort: 'none', // Gemma 4 thinks by default; disabling makes it ~10x faster for these tasks
          stream: false,
        }),
      },
      timeoutMs
    );
    const ms = Date.now() - t0;
    const text = ((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim();
    const tokens = j.usage && j.usage.completion_tokens;
    if (tokens && ms > 0) state.lastTokPerSec = Math.round((tokens / ms) * 1000 * 10) / 10;
    state.lastOkAt = Date.now();
    state.lastError = null;
    state.lastUsed = Date.now();
    return { text, ms, tokens };
  } catch (e) {
    state.lastError = e.message;
    if (/ECONNREFUSED|fetch failed|не ответила/i.test(e.message)) state.reachable = false;
    throw e;
  }
}

module.exports = { state, refresh, chat, load, unload, listModels, runLms };
