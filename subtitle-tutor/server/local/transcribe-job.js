'use strict';
// Background Whisper transcription of a whole local file.
// 60 s chunks (+2 s overlap), starting from the current playback position, then the rest.
// Progress is saved after every chunk to data/transcripts/<hash>.json (per audio track), so a reopened
// file is never recognized twice. Lowest priority in the Whisper queue (after microphone and tab audio),
// paused while the server is in low-memory mode.
const fs = require('fs');
const path = require('path');
const whisper = require('../whisper');
const resources = require('../resources');
const media = require('./media');
const log = require('../log').logger('transcribe-job');

const DIR = path.join(require('../paths').dataDir(), 'transcripts');
fs.mkdirSync(DIR, { recursive: true });
const CHUNK = 60;
const OVERLAP = 2;

const docs = new Map();   // hash -> document (cached)
const jobs = new Map();   // `${hash}:${audio}` -> {hash, audio, file, duration, from, status, reason}
let active = null;        // key of the job being worked on
let loopRunning = false;

function file(hash) {
  return path.join(DIR, `${hash}.json`);
}

function load(hash) {
  if (docs.has(hash)) return docs.get(hash);
  let d = null;
  try {
    d = JSON.parse(fs.readFileSync(file(hash), 'utf8'));
  } catch {}
  if (d) docs.set(hash, d);
  return d;
}

function save(d) {
  fs.writeFileSync(file(d.hash) + '.tmp', JSON.stringify(d));
  fs.renameSync(file(d.hash) + '.tmp', file(d.hash));
}

function track(d, audio) {
  const k = String(audio);
  if (!d.tracks[k]) d.tracks[k] = { chunkSec: CHUNK, done: [], segments: [], languages: {}, model: null, complete: false };
  return d.tracks[k];
}

function totalChunks(duration) {
  return Math.max(1, Math.ceil(duration / CHUNK));
}

function status(hash, audio = 0) {
  const d = load(hash);
  const key = `${hash}:${audio}`;
  const j = jobs.get(key);
  const t = d && d.tracks[String(audio)];
  const n = d ? totalChunks(d.duration) : 0;
  const lang = t && Object.keys(t.languages).length ? Object.entries(t.languages).sort((a, b) => b[1] - a[1])[0][0] : '';
  return {
    status: t && t.complete ? 'complete' : j ? j.status : t && t.done.length ? 'partial' : 'none',
    reason: j && j.reason,
    progress: t ? Math.round((t.done.length / n) * 100) : 0,
    chunksDone: t ? t.done.length : 0,
    chunksTotal: n,
    language: lang,
    model: t && t.model,
    segments: t ? t.segments : [],
    file: d ? path.relative(path.join(__dirname, '..'), file(hash)) : null,
  };
}

// Starts (or re-prioritizes) recognition of `audio` track from position `from`.
function start({ hash, file: mediaFile, name, duration, audio = 0, from = 0 }) {
  let d = load(hash);
  if (!d) {
    d = { hash, name, duration, createdAt: new Date().toISOString(), tracks: {} };
    docs.set(hash, d);
  }
  d.name = name || d.name;
  d.duration = duration || d.duration;
  const t = track(d, audio);
  if (t.complete) return { cached: true, ...status(hash, audio) };
  const key = `${hash}:${audio}`;
  const j = jobs.get(key) || { hash, audio, status: 'queued' };
  Object.assign(j, { file: mediaFile, duration: d.duration, from: Math.max(0, from || 0) });
  jobs.set(key, j);
  active = key; // the most recently opened/seeked file goes first
  loop();
  return { cached: false, ...status(hash, audio) };
}

function nextChunk(t, n, from) {
  const done = new Set(t.done);
  const first = Math.min(n - 1, Math.floor(from / CHUNK));
  for (let i = first; i < n; i++) if (!done.has(i)) return i;
  for (let i = 0; i < first; i++) if (!done.has(i)) return i;
  return -1;
}

function pickJob() {
  if (active && jobs.has(active)) return jobs.get(active);
  for (const [k, j] of jobs) {
    active = k;
    return j;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loop() {
  if (loopRunning) return;
  loopRunning = true;
  try {
    for (;;) {
      const j = pickJob();
      if (!j) break;
      const d = load(j.hash);
      const t = track(d, j.audio);
      const n = totalChunks(d.duration);
      // Respect the resource budget: no background work while memory is short.
      if (resources.state.degraded) {
        j.status = 'paused';
        j.reason = 'мало ресурсов: ' + (resources.state.reason || '');
        await sleep(5000);
        continue;
      }
      if (whisper.state.status !== 'ready') {
        j.status = 'paused';
        j.reason = 'Whisper загружается';
        if (whisper.state.status === 'error') {
          j.status = 'error';
          j.reason = whisper.state.error;
          jobs.delete(`${j.hash}:${j.audio}`);
          continue;
        }
        await sleep(2000);
        continue;
      }
      const idx = nextChunk(t, n, j.from);
      if (idx < 0) {
        t.complete = true;
        save(d);
        j.status = 'complete';
        jobs.delete(`${j.hash}:${j.audio}`);
        if (active === `${j.hash}:${j.audio}`) active = null;
        log.info(`complete: ${d.name} audio#${j.audio}, ${t.segments.length} segments`);
        continue;
      }
      j.status = 'running';
      j.reason = null;
      const s0 = idx * CHUNK;
      const len = Math.min(CHUNK + OVERLAP, d.duration - s0 + 0.5);
      try {
        const wav = await media.extractAudioWav(j.file, s0, len, j.audio);
        let res = { segments: [], language: '' };
        if (wav.length > 44 + 16000) {
          const prev = t.segments.filter((s) => s.end <= s0 + 0.5).slice(-2).map((s) => s.text).join(' ');
          res = await whisper.transcribe(wav, { source: 'file', prompt: prev.slice(-200) || undefined });
        }
        mergeChunk(t, idx, n, res);
        t.model = res.model || t.model;
        if (res.language && res.text) t.languages[res.language] = (t.languages[res.language] || 0) + res.text.length;
        t.done.push(idx);
        save(d);
      } catch (e) {
        log.warn(`chunk ${idx} of ${d.name}: ${e.message}`);
        j.status = 'paused';
        j.reason = e.message;
        await sleep(5000);
        continue;
      }
      await sleep(250); // leave room for interactive requests
    }
  } finally {
    loopRunning = false;
  }
}

function mergeChunk(t, idx, n, res) {
  const s0 = idx * CHUNK;
  const last = idx === n - 1;
  const nextDone = t.done.includes(idx + 1);
  const prevEnd = Math.max(0, ...t.segments.filter((s) => s.start < s0).map((s) => s.end));
  const segs = (res.segments || [])
    .map((s) => ({ start: +(s0 + s.start).toFixed(2), end: +(s0 + s.end).toFixed(2), text: s.text, lang: res.language }))
    // keep segments that start inside this chunk (the overlap belongs to the next chunk)...
    .filter((s) => last || s.start < s0 + CHUNK)
    // ...and that were not already covered by the end of the previous chunk
    .filter((s) => !(t.done.includes(idx - 1) && s.start < prevEnd - 0.3));
  let all = t.segments.concat(segs);
  if (nextDone) {
    // the next chunk was done first: drop its segments that we now cover
    const myEnd = Math.max(0, ...segs.map((s) => s.end));
    all = all.filter((s) => !(s.start >= s0 + CHUNK && s.start < myEnd - 0.3 && !segs.includes(s)));
  }
  t.segments = all.sort((a, b) => a.start - b.start);
}

function cancel(hash) {
  for (const k of [...jobs.keys()]) if (k.startsWith(hash + ':')) jobs.delete(k);
  if (active && active.startsWith(hash + ':')) active = null;
}

module.exports = { start, status, cancel, load, DIR, CHUNK };
