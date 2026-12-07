'use strict';
// Usage diagnostics that survive restarts: JSON lines in logs/diag-YYYY-MM-DD.jsonl.
//  - "sample" every diagnostics.sampleSec: free RAM/VRAM, memory of Chrome / LM Studio / Whisper,
//    Gemma state, degraded mode and the outcome of local requests since the previous sample;
//  - events: server start, degraded mode on/off, Gemma load/unload, local errors;
//  - "client": heartbeats from the extension (JS heap of a tab, whether it is hidden, audio queue).
// Read them with `node diag-report.js` (see the file header). Off: diagnostics.enabled = false.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const settings = require('./settings');

const GB = 1024 ** 3;
const r1 = (x) => Math.round(x * 10) / 10;
const pad = (n) => String(n).padStart(2, '0');

function dir() {
  return require('./paths').logsDir();
}
function dayOf(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function cfg() {
  const s = settings.get();
  return { enabled: true, sampleSec: 60, keepDays: 14, ...(s.diagnostics || {}) };
}

function record(type, data = {}) {
  if (!cfg().enabled) return;
  const now = new Date();
  const line = JSON.stringify({ t: now.toISOString(), type, ...data });
  try {
    fs.mkdirSync(dir(), { recursive: true });
    fs.appendFileSync(path.join(dir(), `diag-${dayOf(now)}.jsonl`), line + '\n');
  } catch {}
}

function prune(now = new Date()) {
  const keep = cfg().keepDays;
  const cutoff = dayOf(new Date(now.getTime() - keep * 86400000));
  let names = [];
  try {
    names = fs.readdirSync(dir());
  } catch {}
  for (const name of names) {
    const m = /^diag-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
    if (m && m[1] < cutoff) fs.rmSync(path.join(dir(), name), { force: true });
  }
}

// ---------------- request outcomes (aggregated between samples) ----------------
let requests = {};
const lastErrorEvent = new Map();
function noteRequest(task, { ok, code, ms = 0, provider } = {}) {
  const a = (requests[task] ||= { n: 0, fail: 0, codes: {}, totalMs: 0, maxMs: 0 });
  a.n++;
  a.totalMs += ms;
  a.maxMs = Math.max(a.maxMs, ms);
  if (!ok) {
    a.fail++;
    a.codes[code || 'error'] = (a.codes[code || 'error'] || 0) + 1;
    // one event per task+code a minute is enough to place it on the timeline
    const key = task + ':' + code;
    if (Date.now() - (lastErrorEvent.get(key) || 0) > 60000) {
      lastErrorEvent.set(key, Date.now());
      record('local_error', { task, code, provider, freeRamGb: r1(os.freemem() / GB) });
    }
  }
}
function takeRequests() {
  const out = {};
  for (const [task, a] of Object.entries(requests)) {
    out[task] = { n: a.n, fail: a.fail, codes: a.codes, avgMs: Math.round(a.totalMs / a.n), maxMs: a.maxMs };
  }
  requests = {};
  return Object.keys(out).length ? out : undefined;
}

// ---------------- processes ----------------
const PROCESS_NAMES = ['chrome.exe', 'llama-server.exe', 'LM Studio.exe', 'python.exe'];

// Command lines are used only to classify a process; they are never written (llama-server has a key in it).
function classify(p) {
  const name = String(p.Name || '').toLowerCase();
  const cmd = String(p.CommandLine || '');
  if (name === 'chrome.exe') return 'chrome';
  if (name === 'llama-server.exe') return 'llama';
  if (name === 'lm studio.exe') return 'lmstudio';
  if (name === 'python.exe' && /whisper_worker\.py/i.test(cmd)) return 'whisper';
  if (name === 'python.exe' && /tts_worker\.py/i.test(cmd)) return 'tts';
  return null;
}
function chromeType(cmd) {
  const t = /--type=([\w-]+)/.exec(cmd || '');
  if (!t) return 'browser';
  if (t[1] === 'renderer') return /--extension-process/.test(cmd) ? 'extension' : 'renderer';
  if (t[1] === 'gpu-process') return 'gpu';
  return 'utility';
}

function groupProcesses(list) {
  const groups = {};
  const renderers = [];
  for (const p of list || []) {
    const g = classify(p);
    if (!g) continue;
    const priv = Number(p.PrivatePageCount) || 0;
    const ws = Number(p.WorkingSetSize) || 0;
    const e = (groups[g] ||= { n: 0, privGb: 0, wsGb: 0 });
    e.n++;
    e.privGb += priv / GB;
    e.wsGb += ws / GB;
    if (g === 'chrome') {
      const type = chromeType(p.CommandLine);
      e.byType = e.byType || {};
      e.byType[type] = (e.byType[type] || 0) + priv / GB;
      if (type === 'renderer') renderers.push(priv / GB);
    }
  }
  for (const e of Object.values(groups)) {
    e.privGb = r1(e.privGb);
    e.wsGb = r1(e.wsGb);
    if (e.byType) for (const k of Object.keys(e.byType)) e.byType[k] = r1(e.byType[k]);
  }
  if (groups.chrome) groups.chrome.topRendererGb = renderers.sort((a, b) => b - a).slice(0, 3).map(r1);
  return groups;
}

function listProcesses() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const filter = PROCESS_NAMES.map((n) => `Name='${n}'`).join(' OR ');
  const ps = `Get-CimInstance Win32_Process -Filter "${filter}" | Select-Object Name,WorkingSetSize,PrivatePageCount,CommandLine | ConvertTo-Json -Compress`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(null);
      try {
        const v = JSON.parse(out || '[]');
        resolve(Array.isArray(v) ? v : [v]);
      } catch {
        resolve(null);
      }
    });
  });
}

// ---------------- sample ----------------
async function sample({ listProcesses: list = listProcesses } = {}) {
  const resources = require('./resources');
  const lm = require('./lmstudio');
  const whisper = require('./whisper');
  const procs = await list();
  const mem = process.memoryUsage();
  const s = {
    ram: { totalGb: r1(os.totalmem() / GB), freeGb: r1(os.freemem() / GB) },
    vram: resources.state.vram ? { usedGb: resources.state.vram.usedGb, freeGb: resources.state.vram.freeGb } : null,
    degraded: resources.state.degraded,
    reason: resources.state.reason || undefined,
    profile: settings.get().profile,
    gemma: { loaded: !!lm.state.loaded, loading: !!lm.state.loading, reachable: lm.state.reachable, model: lm.state.loadedModel || lm.state.model || null },
    whisper: { model: whisper.state.model || null, status: whisper.state.status || null },
    procs: procs ? groupProcesses(procs) : null,
    node: { rssMb: Math.round(mem.rss / 1024 ** 2), heapMb: Math.round(mem.heapUsed / 1024 ** 2) },
    req: takeRequests(),
  };
  record('sample', s);
  return s;
}

// ---------------- client heartbeats ----------------
const CLIENT_FIELDS = {
  source: 'string', tabId: 'number', host: 'string', videoId: 'string', hidden: 'boolean', focused: 'boolean', playing: 'boolean', aheadSec: 'number',
  heapMb: 'number', heapTotalMb: 'number', heapLimitMb: 'number', videos: 'number', translations: 'number',
  asr: 'boolean', overlay: 'boolean', mseKb: 'number', splitKb: 'number', asrPending: 'number', uptimeMin: 'number',
};
function client(body) {
  const out = {};
  for (const [k, type] of Object.entries(CLIENT_FIELDS)) {
    const v = body?.[k];
    if (typeof v !== type) continue;
    if (type === 'string') out[k] = v.slice(0, 100);
    else if (type === 'number') {
      if (Number.isFinite(v)) out[k] = Math.round(v * 10) / 10;
    } else out[k] = v;
  }
  record('client', out);
  return out;
}

// ---------------- lifecycle ----------------
let timer = null;
function start() {
  if (!cfg().enabled) return;
  let prunedDay = '';
  const run = () => {
    const day = dayOf(new Date());
    if (day !== prunedDay) {
      prunedDay = day;
      prune();
    }
    sample().catch(() => {});
  };
  setTimeout(run, 5000).unref();
  timer = setInterval(run, cfg().sampleSec * 1000);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { record, prune, noteRequest, groupProcesses, listProcesses, sample, client, start, stop, dayOf };
