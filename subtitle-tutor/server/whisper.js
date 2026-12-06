'use strict';
// Manages whisper_worker.py: start/restart, priority queue (microphone before tab audio), model switching.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const settings = require('./settings');
const log = require('./log').logger('whisper');

const TMP = require('./paths').tmpDir();
fs.mkdirSync(TMP, { recursive: true });

const state = {
  status: 'stopped', // stopped | starting | ready | error
  model: null,
  device: null,
  computeType: null,
  wantedModel: null,
  error: null,
  queue: 0,
  lastElapsed: null,
};

let proc = null;
let seq = 0;
const pending = new Map(); // id -> {resolve, reject, timer}
const queue = [];           // jobs not yet sent: {priority, payload, resolve, reject}
let busy = false;
let readyWaiters = [];
let restarts = 0;

function effectiveParams() {
  const c = settings.get().whisper;
  const t = settings.readTuned();
  const w = (t && t.whisper) || {};
  return {
    model: w.model || c.model,
    device: w.device || c.device,
    computeType: w.compute_type || c.computeType,
    cpuThreads: w.cpu_threads || Math.max(1, Math.floor(os.cpus().length / 2)),
    beamSize: c.beamSize || 1,
    languages: (c.languages || ['ru', 'en']).join(','),
  };
}

function start(modelOverride) {
  if (proc) return;
  const p = effectiveParams();
  const model = modelOverride || state.wantedModel || p.model;
  state.wantedModel = model;
  state.status = 'starting';
  state.error = null;
  const py = settings.pythonPath();
  const args = [
    path.join(__dirname, 'whisper_worker.py'),
    '--model', model, '--device', p.device, '--compute-type', p.computeType,
    '--cpu-threads', String(p.cpuThreads), '--beam-size', String(p.beamSize), '--languages', p.languages,
  ];
  log.info(`starting worker: ${py} ${args.slice(1).join(' ')}`);
  try {
    proc = spawn(py, args, { cwd: __dirname, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1' } });
  } catch (e) {
    return fail(`Не удалось запустить Python (${py}): ${e.message}`);
  }
  try {
    os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {}
  proc.on('error', (e) => fail(e.code === 'ENOENT' ? `Python не найден (${py}). Запустите install.ps1.` : e.message));
  let stderrTail = '';
  proc.stderr.on('data', (d) => {
    stderrTail = (stderrTail + d).slice(-2000);
  });
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return log.debug('worker: ' + line);
    }
    if (m.event === 'ready') {
      Object.assign(state, { status: 'ready', model: m.model, device: m.device, computeType: m.compute_type, error: null });
      log.info(`ready: ${m.model} on ${m.device} (${m.compute_type}), load ${m.load_s}s`);
      restarts = 0;
      readyWaiters.splice(0).forEach((w) => w.resolve());
      pump();
      // A switch was requested while the worker was still loading (e.g. low-memory mode at startup).
      if (state.wantedModel && state.wantedModel !== m.model) switchModel(state.wantedModel).catch((e) => log.error(e.message));
    } else if (m.event === 'fatal') {
      fail(m.error);
    } else if (m.event === 'warn') {
      log.warn(m.message);
    } else if (m.id != null && pending.has(m.id)) {
      const job = pending.get(m.id);
      pending.delete(m.id);
      clearTimeout(job.timer);
      busy = false;
      if (m.ok) job.resolve(m.result);
      else {
        log.error(`job failed: ${m.error}`);
        job.reject(new Error(m.error));
      }
      pump();
    }
  });
  proc.on('exit', (code) => {
    const wasReady = state.status === 'ready';
    proc = null;
    busy = false;
    for (const [, job] of pending) {
      clearTimeout(job.timer);
      job.reject(new Error('Whisper-процесс завершился'));
    }
    pending.clear();
    if (state.status !== 'error') {
      state.status = 'stopped';
      const tail = stderrTail.trim().split('\n').slice(-3).join(' | ');
      log.error(`worker exited (code ${code}) ${tail}`);
      if (/No module named/i.test(stderrTail)) {
        return fail('Python-зависимости не установлены (faster-whisper). Запустите install.ps1.');
      }
      if (wasReady && restarts < 3) {
        restarts++;
        setTimeout(() => start(), 1000 * restarts);
      }
    }
  });
}

function fail(msg) {
  state.status = 'error';
  state.error = msg;
  log.error(msg);
  readyWaiters.splice(0).forEach((w) => w.reject(new Error(msg)));
  for (const job of queue.splice(0)) job.reject(new Error(msg));
}

function waitReady(timeoutMs = 180000) {
  if (state.status === 'ready') return Promise.resolve();
  if (state.status === 'error') return Promise.reject(new Error(state.error));
  if (!proc) start();
  return new Promise((resolve, reject) => {
    const w = { resolve, reject };
    readyWaiters.push(w);
    setTimeout(() => reject(new Error('Whisper не загрузился вовремя')), timeoutMs);
  });
}

function pump() {
  state.queue = queue.length;
  if (busy || !proc || state.status !== 'ready' || !queue.length) return;
  queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
  const job = queue.shift();
  state.queue = queue.length;
  busy = true;
  const id = ++seq;
  job.timer = setTimeout(() => {
    if (pending.has(id)) {
      pending.delete(id);
      busy = false;
      job.reject(new Error('Whisper: таймаут распознавания'));
      pump();
    }
  }, job.timeoutMs || 120000);
  pending.set(id, job);
  proc.stdin.write(JSON.stringify({ id, ...job.payload }) + '\n');
}

function enqueue(payload, { priority = 1, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    queue.push({ payload, priority, seq: ++seq, resolve, reject, timeoutMs });
    if (!proc && state.status !== 'error') start();
    pump();
  });
}

// audio: Buffer (any format ffmpeg/av can decode; the extension sends 16 kHz mono WAV).
async function transcribe(audio, { source = 'mic', prompt, language } = {}) {
  if (state.status === 'error') throw new Error(state.error);
  // Tab chunks are dropped when the queue is long, so they never delay the user's own voice.
  if (source === 'tab' && queue.filter((j) => j.payload.source === 'tab').length >= 3) {
    throw Object.assign(new Error('Whisper перегружен, фрагмент пропущен'), { code: 'busy' });
  }
  const file = path.join(TMP, `${Date.now()}-${Math.random().toString(36).slice(2)}.audio`);
  fs.writeFileSync(file, audio);
  try {
    const c = settings.get().whisper;
    const res = await enqueue(
      { cmd: 'transcribe', path: file, source, prompt: prompt || (source === 'mic' ? c.micPrompt : undefined), language: language || null },
      // microphone first, then the video being watched (tab audio or its buffer), background file transcription last
      { priority: source === 'mic' ? 0 : source === 'tab' || source === 'stream' ? 1 : 2, timeoutMs: source === 'file' ? 300000 : undefined }
    );
    state.lastElapsed = res.elapsed_s;
    return res;
  } finally {
    fs.unlink(file, () => {});
  }
}

// Switch model at runtime (used by the resource monitor: large-v3-turbo <-> small).
async function switchModel(model) {
  state.wantedModel = model;
  if (!proc || state.status !== 'ready') return;
  if (state.model === model) return;
  log.info(`switching model ${state.model} -> ${model}`);
  const p = effectiveParams();
  const res = await enqueue({ cmd: 'load', model, device: p.device, compute_type: p.computeType }, { priority: -1, timeoutMs: 300000 });
  Object.assign(state, { model: res.model, device: res.device, computeType: res.compute_type });
  log.info(`model now ${res.model} on ${res.device}`);
}

function stop() {
  if (proc) {
    state.status = 'stopped';
    proc.kill();
    proc = null;
  }
}

function restart() {
  stop();
  state.wantedModel = null;
  setTimeout(() => start(), 500);
}

module.exports = { start, stop, restart, transcribe, switchModel, waitReady, state, effectiveParams };
