'use strict';
// Manages tts_worker.py (edge-tts + Piper fallback). Requests run concurrently, matched by id.
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const readline = require('readline');
const settings = require('./settings');
const { normalizeSegments } = require('./lang');
const log = require('./log').logger('tts');

const state = { status: 'stopped', edge: null, error: null, lastEngine: null };
let proc = null;
let seq = 0;
const pending = new Map();
let readyPromise = null;

function start() {
  if (proc) return readyPromise;
  const py = settings.pythonPath();
  state.status = 'starting';
  readyPromise = new Promise((resolve, reject) => {
    proc = spawn(py, [path.join(__dirname, 'tts_worker.py')], { cwd: __dirname, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    try {
      os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {}
    let errTail = '';
    proc.stderr.on('data', (d) => (errTail = (errTail + d).slice(-1500)));
    proc.on('error', (e) => {
      state.status = 'error';
      state.error = e.code === 'ENOENT' ? `Python не найден (${py}). Запустите install.ps1.` : e.message;
      reject(new Error(state.error));
    });
    proc.on('exit', (code) => {
      log.error(`tts worker exited (${code}) ${errTail.trim().split('\n').slice(-2).join(' | ')}`);
      proc = null;
      readyPromise = null;
      if (state.status !== 'error') state.status = 'stopped';
      for (const [, p] of pending) p.reject(new Error('TTS-процесс завершился'));
      pending.clear();
      reject(new Error('TTS worker exited'));
    });
    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.event === 'ready') {
        state.status = 'ready';
        state.edge = m.edge;
        log.info(`ready (edge-tts: ${m.edge ? 'yes' : 'no'})`);
        resolve();
      } else if (m.id != null && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        clearTimeout(p.timer);
        m.ok ? p.resolve(m) : p.reject(new Error(m.error));
      }
    });
  });
  readyPromise.catch(() => {});
  return readyPromise;
}

async function call(payload, timeoutMs = 30000) {
  await start();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('TTS: таймаут'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
  });
}

// segments: [{lang, text}] or a string. opts: {voices, rate, rates: {lang: rate}, engine, nativeLang}
async function synthesize(segments, opts = {}) {
  const t = settings.get().tts;
  const segs = normalizeSegments(segments, opts.nativeLang || 'ru');
  if (!segs.length) return { audio: [] };
  const res = await call({
    segments: segs,
    voices: { ...t.voices, ...(opts.voices || {}) },
    rate: opts.rate ?? t.rate ?? 0,
    rates: opts.rates || {},
    piper: t.piper,
    engine: opts.engine || 'auto',
  });
  state.lastEngine = res.audio.map((a) => a.engine).join(',');
  // Piper has a different voice: when it stands in for edge-tts, the reply switches voices mid-way.
  for (const a of res.audio) if (a.fallback) log.warn(`edge-tts failed, Piper used for "${a.text.slice(0, 40)}": ${a.fallback.slice(0, 200)}`);
  return { audio: res.audio.map(({ fallback, ...a }) => a) };
}

async function voices() {
  const res = await call({ cmd: 'voices' }, 20000);
  return res.voices;
}

function stop() {
  if (proc) proc.kill();
}

module.exports = { start, synthesize, voices, state, stop };
