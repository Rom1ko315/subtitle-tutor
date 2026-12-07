'use strict';
// Look-ahead recognition of web videos from the audio the page's player has already buffered.
// The extension taps the player's Media Source buffer (extension/mse_tap.js) and posts every audio
// fragment with its place on the video timeline. Fragments are decoded to 16 kHz PCM on arrival; a loop
// recognizes ~30 s pieces starting at the playback position and runs up to AHEAD seconds in front of it,
// so subtitles are ready before the words are heard (tab capture can only hear them as they play).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const whisper = require('./whisper');
const media = require('./local/media');
const { detectLang } = require('./lang');
const log = require('./log').logger('stream-asr');

// the same rule as covers() in extension/lib/cues.js: `newer` covers over half of `old`
const covers = (newer, old) =>
  Math.min(newer.end, old.end) - Math.max(newer.start, old.start) > 0.5 * Math.max(0, old.end - old.start);

const RATE = 16000;
const CHUNK = 30; // seconds per Whisper request
const PAD = 2; // audio past the cut, so a phrase on the boundary is heard to its end
const MIN_PIECE = 12; // a shorter piece is taken from the buffer without waiting for a full one
const RECHECK = 5; // s at the end of a piece without recognized speech that the next piece hears again
const AHEAD = 150; // no work further than this ahead of playback
const KEEP = 15 * 60; // seconds of decoded audio kept per video
const IDLE_MS = 120000; // a video nobody asks about is dropped
const TMP = require('./paths').tmpDir();
fs.mkdirSync(TMP, { recursive: true });

const jobs = new Map(); // videoId -> job
let looping = false;
let decodeChain = Promise.resolve();

function job(videoId) {
  let j = jobs.get(videoId);
  if (!j) {
    j = { videoId, frags: [], inits: new Map(), covered: [], lines: [], seq: 0, t: 0, tWall: Date.now(), paused: true, rate: 1, seen: Date.now(), pushedAt: 0, langs: {}, error: null, retryAt: 0, chunks: 0 };
    jobs.set(videoId, j);
  }
  j.seen = Date.now();
  return j;
}

function position(j) {
  return j.paused ? j.t : j.t + ((Date.now() - j.tWall) / 1000) * j.rate;
}

// One fragment (with its initialization segment) -> 16 kHz mono s16le PCM.
function decode(init, data, mime) {
  const run = () =>
    new Promise((resolve, reject) => {
      const file = path.join(TMP, `mse-${Date.now()}-${Math.random().toString(36).slice(2)}.${/webm/i.test(mime) ? 'webm' : 'mp4'}`);
      fs.writeFileSync(file, init ? Buffer.concat([init, data]) : data);
      const p = spawn(media.ffmpeg(), ['-nostdin', '-hide_banner', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true });
      try {
        os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {}
      const out = [];
      let err = '';
      p.stdout.on('data', (d) => out.push(d));
      p.stderr.on('data', (d) => (err += d));
      const done = (e, v) => {
        fs.unlink(file, () => {});
        e ? reject(e) : resolve(v);
      };
      p.on('error', (e) => done(e.code === 'ENOENT' ? new Error('ffmpeg не найден') : e));
      p.on('close', (code) => (code === 0 ? done(null, Buffer.concat(out)) : done(new Error(`ffmpeg: ${err.trim().slice(-300)}`))));
    });
  // one ffmpeg at a time: a panel that just opened sends a minute of fragments at once
  const r = decodeChain.then(run, run);
  decodeChain = r.catch(() => {});
  return r;
}

async function push({ videoId, sb, mime = '', start, end, init, reuseInit, data }) {
  start = Number(start);
  end = Number(end);
  if (!videoId || !data || !isFinite(start) || !(end > start)) throw Object.assign(new Error('bad fragment'), { status: 400 });
  if (reuseInit && !jobs.get(String(videoId))?.inits.has(sb)) {
    throw Object.assign(new Error('stream_init_required'), { status: 409 });
  }
  const j = job(String(videoId));
  const header = reuseInit ? j.inits.get(sb) : init ? Buffer.from(init, 'base64') : null;
  const pcm = await decode(header, Buffer.from(data, 'base64'), mime);
  if (init && header) j.inits.set(sb, header);
  if (pcm.length < RATE / 5) return { ok: true, skipped: true };
  // the same stretch appended again (after a seek or a quality switch) replaces the old copy
  j.frags = j.frags.filter((f) => f.end <= start + 0.1 || f.start >= end - 0.1);
  j.frags.push({ start, end, pcm, sb });
  j.frags.sort((a, b) => a.start - b.start);
  j.pushedAt = Date.now();
  // memory cap: drop the audio farthest from the playback position
  let total = j.frags.reduce((s, f) => s + f.end - f.start, 0);
  const pos = position(j);
  while (total > KEEP && j.frags.length > 1) {
    const far = Math.abs(j.frags[0].start - pos) > Math.abs(j.frags[j.frags.length - 1].end - pos) ? 0 : j.frags.length - 1;
    const [f] = j.frags.splice(far, 1);
    total -= f.end - f.start;
  }
  loop();
  return { ok: true };
}

// First point at or after `from` that has not been recognized yet.
function gapFrom(j, from) {
  let g = from;
  for (const [a, b] of j.covered) if (a <= g + 0.3 && b > g) g = b;
  return g;
}

function coverAdd(j, a, b) {
  const all = j.covered.concat([[a, b]]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 0.3) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  j.covered = out;
}

// Next piece to recognize: {g, len, full} or null when there is nothing to do yet.
function nextWork(j) {
  if (Date.now() < j.retryAt) return null;
  const t = position(j);
  let g = gapFrom(j, Math.max(0, t - 0.5));
  if (g > t + AHEAD) return null;
  let i = j.frags.findIndex((f) => f.start <= g + 0.05 && f.end > g + 0.2);
  if (i < 0) {
    // a small hole in the buffer: start at the next fragment
    i = j.frags.findIndex((f) => f.start > g && f.start < g + 1);
    if (i < 0) return null;
    g = j.frags[i].start;
  }
  let runEnd = j.frags[i].end;
  for (let k = i + 1; k < j.frags.length && runEnd < g + CHUNK + PAD; k++) {
    if (j.frags[k].start > runEnd + 0.25) break;
    runEnd = Math.max(runEnd, j.frags[k].end);
  }
  const len = Math.min(runEnd, g + CHUNK + PAD) - g;
  const full = len >= CHUNK + PAD - 0.01;
  if (!full) {
    // A shorter piece when enough of it is buffered to give Whisper context, when playback is about
    // to reach it, or when no more audio is coming (the end of the video, or the player stopped buffering).
    const enough = len >= MIN_PIECE;
    const nearLive = runEnd - t < 25 && len >= 3;
    const stalled = Date.now() - j.pushedAt > 15000 && len >= 1;
    if (!enough && !nearLive && !stalled) return null;
  }
  return { g, len, full };
}

function wavOf(j, g, len) {
  const n = Math.round(len * RATE);
  const pcm = Buffer.alloc(n * 2);
  for (const f of j.frags) {
    if (f.end <= g || f.start >= g + len) continue;
    const dst = Math.round((f.start - g) * RATE);
    const from = Math.max(0, -dst);
    const to = Math.min(f.pcm.length / 2, n - dst);
    if (to > from) f.pcm.copy(pcm, (dst + from) * 2, from * 2, to * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const MAX_WORD = 2; // s: a longer "word" has swallowed a pause
const PAUSE = 1.2; // s of silence between words that ends a line even without punctuation
const MAX_CPS = 25; // characters per second: nobody speaks faster, so such a line has a broken end

// A Whisper segment often holds several sentences, and its edges include silence. With word times
// each sentence gets its own exact start and end. `limit`: the piece length (no time past the audio).
function sentences(seg, g, limit) {
  const r2 = (x) => +x.toFixed(2);
  const words = (seg.words || [])
    .map(([s, e, w]) => ({ start: g + s, end: g + Math.min(e, limit), w }))
    .filter((w) => w.w.trim() && w.end > w.start);
  if (!words.length) return [{ start: r2(g + seg.start), end: r2(g + Math.min(seg.end, limit)), text: seg.text }];
  const out = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map((w) => w.w).join('').replace(/\s+/g, ' ').trim();
    const start = cur[0].start;
    const end = Math.max(cur[cur.length - 1].end, start + text.length / MAX_CPS);
    out.push({ start: r2(start), end: r2(end), text });
    cur = [];
  };
  for (const w of words) {
    if (w.end - w.start > MAX_WORD) {
      if (cur.length) w.end = w.start + MAX_WORD;
      else w.start = w.end - MAX_WORD; // the silence before the first word
    }
    if (cur.length && w.start - cur[cur.length - 1].end > PAUSE) flush();
    cur.push(w);
    if (/[.!?…]["»”')\]]*$/.test(w.w.trim())) flush();
  }
  flush();
  return out;
}

async function recognize(j, { g, len, full }) {
  const prompt = j.lines.filter((l) => l.end <= g + 0.5).slice(-2).map((l) => l.text).join(' ').slice(-200);
  const res = await whisper.transcribe(wavOf(j, g, len), { source: 'stream', prompt: prompt || undefined });
  // Whisper sometimes stretches the last segment past the end of the audio it was given
  const segs = (res.segments || [])
    .map((s) => ({ start: +(g + s.start).toFixed(2), end: +(g + Math.min(s.end, len)).toFixed(2), text: s.text, raw: s }))
    .filter((s) => s.end > s.start);
  // Cut at CHUNK; a phrase across the cut is kept whole if the padding holds its end, otherwise it is
  // left for the next piece, which then starts where it starts.
  const cut = full ? g + CHUNK : g + len - 0.6;
  let covEnd = cut;
  const kept = [];
  for (const s of segs) {
    if (s.end <= cut) kept.push(s);
    else if (s.start < cut) {
      if (s.end <= g + len - 0.2 || s.start <= g + 1) {
        kept.push(s);
        covEnd = Math.max(covEnd, s.end);
      } else covEnd = Math.min(covEnd, s.start);
    }
  }
  // Speech cut off by the end of the piece often comes back as nothing at all. So the stretch after
  // the last recognized words is not trusted: up to RECHECK seconds of it go to the next piece again.
  const lastEnd = Math.max(g, ...kept.map((s) => s.end));
  covEnd = Math.min(covEnd, Math.max(lastEnd + 0.5, cut - RECHECK));
  if (!full && Date.now() - j.pushedAt > 15000) covEnd = Math.max(covEnd, g + len); // nothing more is coming
  if (covEnd <= g + 0.5) covEnd = g + len;
  covEnd = Math.min(covEnd, g + len);
  // One line per sentence. The language Whisper names is one for the whole piece; a line's own
  // alphabet is more exact.
  // A line that mostly overlaps one recognized before (the re-heard tail of the previous piece) is a
  // duplicate.
  const dup = (x) => j.lines.some((l) => Math.min(l.end, x.end) - Math.max(l.start, x.start) > 0.5 * (x.end - x.start));
  // A new line that mostly covers an old one is its better version (the old was cut off at the piece
  // end): the old goes, as clients drop it too (replaceCueLines), so a later replay has no stale lines.
  for (const s of kept) {
    for (const x of sentences(s.raw, g, len)) {
      if (dup(x)) continue;
      j.lines = j.lines.filter((l) => !covers(x, l));
      j.lines.push({ ...x, lang: detectLang(x.text, res.language || 'en'), seq: ++j.seq });
    }
  }
  j.lines.sort((a, b) => a.start - b.start);
  coverAdd(j, g, covEnd);
  if (res.language && res.text) j.langs[res.language] = (j.langs[res.language] || 0) + res.text.length;
  j.chunks++;
  j.error = null;
}

async function loop() {
  if (looping) return;
  looping = true;
  try {
    for (;;) {
      for (const [id, j] of jobs) if (Date.now() - j.seen > IDLE_MS) jobs.delete(id);
      // the video asked about most recently goes first
      const order = [...jobs.values()].sort((a, b) => b.seen - a.seen);
      let j = null;
      let w = null;
      for (const x of order) if ((w = nextWork(x))) {
        j = x;
        break;
      }
      if (!j) break; // started again by the next push or tick
      try {
        await recognize(j, w);
      } catch (e) {
        j.error = e.message;
        j.retryAt = Date.now() + 3000;
        log.warn(`${j.videoId} @${w.g.toFixed(1)}: ${e.message}`);
      }
    }
  } finally {
    looping = false;
  }
}

// The extension reports the playback position and takes the lines recognized since `since`.
function tick({ videoId, t, paused, rate, since = 0 }) {
  const j = jobs.get(String(videoId));
  if (!j) return { status: 'none' };
  j.seen = Date.now();
  if (isFinite(Number(t))) {
    j.t = Number(t);
    j.tWall = Date.now();
  }
  j.paused = !!paused;
  j.rate = Number(rate) || 1;
  const pos = position(j);
  const covered = j.covered.find(([a, b]) => a <= pos + 0.3 && b > pos);
  let buffered = pos;
  for (const f of j.frags) if (f.start <= buffered + 0.25 && f.end > buffered) buffered = f.end;
  loop();
  const lang = Object.entries(j.langs).sort((a, b) => b[1] - a[1])[0];
  return {
    status: j.error ? 'error' : j.frags.length ? 'ok' : 'waiting',
    error: j.error,
    lines: j.lines.filter((l) => l.seq > since),
    seq: j.seq,
    ahead: covered ? +(covered[1] - pos).toFixed(1) : 0, // recognized this far ahead of playback
    buffered: +(buffered - pos).toFixed(1), // audio the player holds ahead
    lang: lang ? lang[0] : '',
  };
}

function stop({ videoId }) {
  jobs.delete(String(videoId));
  return { ok: true };
}

module.exports = { push, tick, stop };
