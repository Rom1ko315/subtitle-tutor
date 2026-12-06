// Local video player (extension page). Plays files through the local server: directly with HTTP Range
// when Chrome can decode the file, otherwise as an ffmpeg-remuxed fragmented MP4 stream (AC3/DTS → AAC,
// MKV/AVI → MP4) that restarts at the nearest keyframe on seek. Talks to the side panel with the same
// protocol as content.js (cs:video / cs:event / cs:cues / cs:hotkey; commands arrive as player:cmd),
// so the tutor works exactly as on YouTube. videoId = "file:<fingerprint>".
import { t, setLang, applyI18n } from './i18n.js';
import { fingerprint } from './fingerprint.js';
import { PcmCapture, encodeWav, rms } from './audio.js';
import './lib/cues.js';
import './lib/mark-key.js';

const $ = (id) => document.getElementById(id);
const { createCueTrack, markNeighbours } = globalThis.ST_Cues;
const acceptMarkKey = globalThis.ST_MarkKey.createMarkKeyFilter();
const video = $('video');
const SUB_EXT = /\.(srt|vtt|ass|ssa)$/i;
const VIDEO_EXT = /\.(mp4|mkv|webm|mov|avi|m4v)$/i;

let S = { server: 'http://127.0.0.1:8765', pair: 'ru-en', uiLang: 'ru' };
let myTabId = null;
let F = null;              // file info from /local/open, or {hash, name, size, blob: true} for an unlocated drop
let mode = 'direct';       // direct | stream | blob
let offset = 0;            // stream: file time of the stream's first frame
let audioIdx = 0;
let switching = false;     // stream (re)start in progress: native media events are not user actions
let wantPaused = true;     // paused state to keep across a stream restart
let streamSeq = 0;
let lastVt = 0;
let ourSeekUntil = 0;
let ourPauseUntil = 0;
let duckedFrom = null;
let retriedToken = false;
let cues = [];             // cues shown in the overlay
let subChoice = 'off';
let trLines = [];          // Whisper transcript of the file (server job or live blob ASR)
let trTimer = null;
let trComplete = false;
let lastTrFrom = -1e9;

// ============================================================ helpers
async function api(path, body, { timeoutMs = 60000, raw, rawType } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const opts = { signal: ctrl.signal };
    if (raw) Object.assign(opts, { method: 'POST', body: raw, headers: { 'content-type': rawType || 'application/octet-stream' } });
    else if (body !== undefined) Object.assign(opts, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const r = await fetch(S.server + path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status, body: j });
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('timeout');
    if (e instanceof TypeError) throw Object.assign(new Error(t('server_offline')), { offline: true });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
function fmtSize(b) {
  return b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB';
}
const once = (el, ev) => new Promise((r) => el.addEventListener(ev, r, { once: true }));

const vt = () => (mode === 'stream' ? offset + (video.currentTime || 0) : video.currentTime || 0);
const dur = () => (F && F.duration) || (isFinite(video.duration) ? video.duration : 0);

function state() {
  return {
    t: vt(),
    d: dur(),
    paused: switching ? wantPaused : video.paused,
    // waiting for data (or restarting the stream after a seek): the time stands still
    stalled: !video.paused && (switching || video.readyState < 3 || video.seeking),
    rate: video.playbackRate,
    vol: duckedFrom != null ? duckedFrom : video.volume,
    muted: video.muted,
    ducked: duckedFrom != null,
    wall: Date.now(),
  };
}

function send(msg) {
  try {
    chrome.runtime.sendMessage(msg).catch(() => {});
  } catch {}
}
function report() {
  if (!F) return;
  send({ type: 'cs:video', isTop: true, frameUrl: location.href, score: 1e9, state: state(), file: { hash: F.hash, audio: audioIdx, mode } });
}
function event(name, extra = {}) {
  send({ type: 'cs:event', event: name, state: state(), isTop: true, ...extra });
}
function setMsg(text) {
  $('playerMsg').textContent = text || '';
}

// ============================================================ open a file
async function openByHash(hash) {
  try {
    const info = await api('/local/open', { hash });
    await start(info);
  } catch (e) {
    showStart(e.status === 404 ? t('pl_moved') : e.message);
  }
}

async function pickFile() {
  $('startMsg').textContent = t('pl_dialog');
  try {
    const info = await api('/local/pick', { kind: 'video' }, { timeoutMs: 15 * 60 * 1000 });
    $('startMsg').textContent = '';
    if (info.cancelled) return;
    await start(info);
  } catch (e) {
    $('startMsg').textContent = e.message;
  }
}

// Drag & drop / browser file input: the browser hides the path, so the server finds the file by fingerprint.
async function openDropped(file) {
  if (SUB_EXT.test(file.name)) {
    if (F) return loadManualSubs(file);
    return ($('startMsg').textContent = t('pl_subs_first'));
  }
  if (!VIDEO_EXT.test(file.name) && !/^video\//.test(file.type)) return ($('startMsg').textContent = t('pl_not_video'));
  const msgEl = F ? $('playerMsg') : $('startMsg');
  msgEl.textContent = t('pl_hashing');
  const hash = await fingerprint(file);
  msgEl.textContent = t('pl_locating');
  try {
    const info = await api('/local/locate', { name: file.name, size: file.size, hash }, { timeoutMs: 30000 });
    msgEl.textContent = '';
    return start(info);
  } catch (e) {
    if (!e.body || !e.body.notFound) msgEl.textContent = e.message;
  }
  // Not found on disk (or server offline): play the browser's copy; only codecs Chrome supports.
  startBlob(file, hash);
}

function streamUrl(start) {
  return `${S.server}/local/stream/${F.hash}?t=${start.toFixed(3)}&audio=${audioIdx}&k=${F.token}`;
}

async function start(info) {
  cleanupFile();
  F = info;
  retriedToken = false;
  history.replaceState(null, '', `player.html?h=${info.hash}`);
  document.title = `${info.name} — Subtitle Tutor`;
  const pref = await getPref(info.hash);
  const defAudio = info.audio.findIndex((a) => a.default);
  audioIdx = pref.audio != null && pref.audio < info.audio.length ? pref.audio : Math.max(0, defAudio);
  mode = info.playback.mode;
  showStage();
  $('fileName').textContent = info.name;
  $('fileName').title = info.path;
  renderModeInfo();
  buildAudioSel();
  buildSubSel();
  offset = 0;
  wantPaused = true;
  video.src = mode === 'direct' ? `${S.server}/local/media/${info.hash}?k=${info.token}` : streamUrl(0);
  pushRecent({ hash: info.hash, name: info.name, path: info.path, size: info.size, duration: info.duration });
  await chooseDefaultSubs(pref.sub);
  offerResume();
  report();
}

function startBlob(file, hash) {
  cleanupFile();
  F = { hash, name: file.name, size: file.size, blob: true, duration: 0, audio: [], subtitles: { sidecar: [], embedded: [] }, playback: { mode: 'blob' } };
  mode = 'blob';
  history.replaceState(null, '', `player.html?h=${hash}`);
  document.title = `${file.name} — Subtitle Tutor`;
  showStage();
  $('fileName').textContent = file.name;
  renderModeInfo();
  buildAudioSel();
  buildSubSel();
  video.src = URL.createObjectURL(file);
  once(video, 'loadedmetadata').then(() => {
    F.duration = video.duration;
    pushRecent({ hash, name: file.name, path: null, size: file.size, duration: video.duration });
    offerResume();
  });
  setMsg(t('pl_blob_mode'));
  chooseDefaultSubs(null);
}

function cleanupFile() {
  stopTranscriptPoll();
  stopLiveAsr();
  trLines = [];
  trComplete = false;
  cues = [];
  renderSubs();
  setMsg('');
  if (video.src && video.src.startsWith('blob:')) URL.revokeObjectURL(video.src);
}

function renderModeInfo() {
  const p = F.playback;
  const el = $('modeInfo');
  if (mode === 'direct') el.textContent = t('pl_mode_direct');
  else if (mode === 'blob') el.textContent = t('pl_mode_blob');
  else el.textContent = (p.videoCopy ? t('pl_mode_remux') : t('pl_mode_transcode'));
  el.title = p.reason || '';
}

// ============================================================ playback & seeking

// Restarts the server stream at the keyframe before `target` (file time). The stream has no length, so
// Chrome treats it as non-seekable (video.seekable is empty, setting currentTime restarts the download):
// every seek is a new stream, accurate to the keyframe (usually < 2–5 s before the target).
async function restartStream(target) {
  const seq = ++streamSeq;
  if (!switching) wantPaused = video.paused;
  switching = true;
  $('spinner').classList.remove('hidden');
  try {
    const r = await api(`/local/seek/${F.hash}?t=${target.toFixed(3)}`, undefined, { timeoutMs: 30000 });
    if (seq !== streamSeq) return;
    offset = r.start;
    video.src = streamUrl(r.start);
    await once(video, 'loadedmetadata');
    if (seq !== streamSeq) return;
    if (!wantPaused) await video.play().catch(() => {});
  } catch (e) {
    setMsg(e.message);
  } finally {
    if (seq === streamSeq) {
      switching = false;
      $('spinner').classList.add('hidden');
      lastVt = vt();
    }
  }
}

async function seekTo(target, { byUs = false } = {}) {
  if (!F) return;
  const d = dur();
  target = Math.max(0, d ? Math.min(d - 0.3, target) : target);
  const from = vt();
  if (byUs) ourSeekUntil = Date.now() + 1500;
  if (mode !== 'stream') {
    video.currentTime = target; // the native 'seeking' event reports it
    return;
  }
  event('seek', { from, to: target, byUs: Date.now() < ourSeekUntil });
  lastVt = target;
  onSeekForTranscript(target);
  await restartStream(target);
}

function play() {
  if (switching) wantPaused = false;
  else video.play().catch(() => {});
}
function pause() {
  ourPauseUntil = Date.now() + 800;
  if (switching) wantPaused = true;
  else video.pause();
}
function toggle() {
  (switching ? wantPaused : video.paused) ? play() : pause();
}

function unduck() {
  if (duckedFrom != null) video.volume = duckedFrom;
  duckedFrom = null;
}

video.addEventListener('timeupdate', () => {
  if (!video.seeking && !switching) lastVt = vt();
  renderTime();
  renderSubs();
});
video.addEventListener('seeking', () => {
  if (switching) return;
  event('seek', { from: lastVt, to: vt(), byUs: Date.now() < ourSeekUntil });
  onSeekForTranscript(vt());
  lastVt = vt();
});
video.addEventListener('play', () => {
  $('btnPlay').textContent = '⏸';
  if (!switching) event('play');
});
video.addEventListener('pause', () => {
  $('btnPlay').textContent = '▶';
  if (!switching) event('pause', { byUs: Date.now() < ourPauseUntil });
});
video.addEventListener('ratechange', () => event('ratechange'));
video.addEventListener('ended', () => {
  if (mode === 'stream' && dur() && vt() < dur() - 2) return; // stream was cut short; not the real end
  event('ended');
  savePos(true);
});
video.addEventListener('waiting', () => {
  $('spinner').classList.remove('hidden');
  event('waiting');
});
video.addEventListener('playing', () => {
  $('spinner').classList.add('hidden');
  event('playing');
});
video.addEventListener('canplay', () => !switching && $('spinner').classList.add('hidden'));
video.addEventListener('error', async () => {
  if (!F || switching) return;
  const err = video.error;
  if (F.blob) return setMsg(t('pl_blob_unsupported'));
  // The server restarted (new media token) — refresh the file info once.
  if (!retriedToken) {
    retriedToken = true;
    try {
      const info = await api('/local/open', { hash: F.hash });
      F.token = info.token;
    } catch (e) {
      return setMsg(e.message);
    }
  }
  if (mode === 'direct') {
    // Chrome could not decode the file after all: switch to the server stream.
    mode = 'stream';
    renderModeInfo();
    setMsg(t('pl_fallback_stream'));
  }
  restartStream(lastVt);
  console.warn('video error', err && err.code, err && err.message);
});

function renderTime() {
  const d = dur();
  const cur = vt();
  $('time').textContent = `${fmt(cur)} / ${fmt(d)}`;
  if (!seekDragging && d) $('seek').value = String(Math.round((cur / d) * 1000));
}

// ============================================================ audio tracks
function buildAudioSel() {
  const sel = $('audioSel');
  const list = F.audio || [];
  sel.parentElement.classList.toggle('hidden', list.length < 2);
  sel.innerHTML = list
    .map((a, i) => `<option value="${i}">${i + 1}. ${(a.lang || '??').toUpperCase()} ${a.codec}${a.channels ? ' ' + a.channels + 'ch' : ''}${a.title ? ' — ' + escapeHtml(a.title) : ''}</option>`)
    .join('');
  sel.value = String(audioIdx);
}

$('audioSel').addEventListener('change', async (e) => {
  audioIdx = Number(e.target.value);
  setPref({ audio: audioIdx });
  if (mode === 'stream') await restartStream(vt());
  if (subChoice === 'whisper') startWhisper();
  report();
});

// ============================================================ subtitles
function buildSubSel() {
  const sel = $('subSel');
  const opts = [`<option value="off">${t('pl_sub_off')}</option>`];
  for (const s of F.subtitles.sidecar) opts.push(`<option value="s:${s.n}">📄 ${escapeHtml(s.name)}</option>`);
  for (const s of F.subtitles.embedded) {
    const label = `${t('pl_sub_embedded')} ${s.index + 1}: ${(s.lang || '??').toUpperCase()}${s.title ? ' — ' + escapeHtml(s.title) : ''}${s.forced ? ' (forced)' : ''}`;
    opts.push(`<option value="e:${s.index}"${s.text ? '' : ' disabled'}>${label}${s.text ? '' : ' — ' + t('pl_sub_image')}</option>`);
  }
  opts.push(`<option value="whisper">🎙 ${t('pl_sub_whisper')}</option>`);
  if (manualCues) opts.push(`<option value="manual">📎 ${t('pl_sub_manual')}</option>`);
  opts.push(`<option value="load">${t('pl_sub_load')}</option>`);
  sel.innerHTML = opts.join('');
  sel.value = subChoice;
}

async function chooseDefaultSubs(saved) {
  const audioLang = (F.audio[audioIdx] || {}).lang || '';
  const learn = S.pair === 'en-ru' ? 'ru' : 'en';
  const cands = [
    ...F.subtitles.sidecar.map((s) => ({ v: `s:${s.n}`, lang: s.lang })),
    ...F.subtitles.embedded.filter((s) => s.text && !s.forced).map((s) => ({ v: `e:${s.index}`, lang: s.lang })),
  ];
  let pick = saved && saved !== 'manual' && saved !== 'load' && (saved === 'off' || saved === 'whisper' || cands.some((c) => c.v === saved)) ? saved : null;
  if (!pick && cands.length) {
    // Subtitles in the spoken language first (the tutor follows what is said), then the language being learned.
    pick = (cands.find((c) => audioLang && c.lang === audioLang) || cands.find((c) => c.lang === learn) || cands.find((c) => !c.lang) || cands[0]).v;
  }
  await selectSubs(pick || 'whisper', { save: false });
}

async function selectSubs(value, { save = true } = {}) {
  if (value === 'load') {
    $('subSel').value = subChoice;
    return $('subInput').click();
  }
  subChoice = value;
  $('subSel').value = value;
  if (save) setPref({ sub: value });
  if (value !== 'whisper') {
    stopTranscriptPoll();
    stopLiveAsr();
  }
  $('trInfo').classList.toggle('hidden', value !== 'whisper');
  try {
    if (value === 'off') {
      cues = [];
    } else if (value === 'whisper') {
      cues = trLines;
      startWhisper();
    } else if (value === 'manual') {
      cues = manualCues || [];
    } else {
      const [kind, n] = value.split(':');
      setMsg(t('pl_sub_loading'));
      const r = await api(`/local/subtitles/${F.hash}?kind=${kind === 'e' ? 'embedded' : 'sidecar'}&n=${n}`, undefined, { timeoutMs: 120000 });
      if (subChoice !== value) return;
      cues = r.cues;
      cues.lang = r.lang;
      setMsg('');
    }
  } catch (e) {
    cues = [];
    setMsg(e.message);
  }
  renderSubs(true);
  sendCues();
}

function sendCues() {
  if (!F) return;
  if (subChoice === 'off') return;
  const whisper = subChoice === 'whisper';
  const lines = (whisper ? trLines : cues).map((c) => ({ start: c.start, end: c.end, text: c.text }));
  if (!lines.length) return;
  const lang = whisper ? trLang() : cues.lang || '';
  send({ type: 'cs:cues', isTop: true, lang, label: $('subSel').selectedOptions[0]?.textContent || '', kind: whisper ? 'whisper' : 'track', lines });
}

let manualCues = null;
async function loadManualSubs(file) {
  try {
    const buf = await file.arrayBuffer();
    const r = await api(`/local/subtitles/parse?name=${encodeURIComponent(file.name)}`, undefined, { raw: buf });
    if (!r.cues.length) throw new Error(t('pl_sub_empty'));
    manualCues = r.cues;
    manualCues.lang = r.lang;
    manualCues.manual = true;
    cues = manualCues;
    buildSubSel();
    await selectSubs('manual', { save: false });
    setMsg(`${file.name}: ${r.count}`);
  } catch (e) {
    setMsg(e.message);
  }
}

let lastSubHtml = '';
function renderSubs(force) {
  const time = vt();
  const list = subChoice === 'whisper' ? trLines : cues;
  let text = '';
  if (subChoice !== 'off' && list && list.length) {
    // binary search for the last cue starting before `time`
    let lo = 0;
    let hi = list.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].start <= time) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    const shown = [];
    for (let i = idx; i >= 0 && i > idx - 4; i--) if (list[i].end >= time) shown.unshift(list[i].text);
    text = shown.join('\n');
  }
  if (!force && text === lastSubHtml) return;
  lastSubHtml = text;
  const box = $('subs');
  box.innerHTML = '';
  if (text) {
    const s = document.createElement('span');
    s.textContent = text;
    box.appendChild(s);
  }
}

// ============================================================ Whisper transcript of the whole file
function trLang() {
  const votes = {};
  for (const l of trLines) if (l.lang) votes[l.lang] = (votes[l.lang] || 0) + l.text.length;
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

async function startWhisper() {
  stopTranscriptPoll();
  if (F.blob) return startLiveAsr();
  trLines = [];
  trComplete = false;
  cues = trLines;
  $('trInfo').classList.remove('hidden');
  $('trInfo').textContent = 'Whisper…';
  try {
    const r = await api(`/local/transcribe/${F.hash}`, { audio: audioIdx, from: vt() });
    lastTrFrom = vt();
    if (r.cached) $('trInfo').textContent = t('pl_tr_cached');
  } catch (e) {
    $('trInfo').textContent = 'Whisper: ' + e.message;
    return;
  }
  pollTranscript();
}

async function pollTranscript() {
  clearTimeout(trTimer);
  if (!F || subChoice !== 'whisper' || F.blob) return;
  try {
    const r = await api(`/local/transcript/${F.hash}?audio=${audioIdx}&since=${trLines.length}`, undefined, { timeoutMs: 15000 });
    const changed = r.total !== trLines.length;
    if (changed) {
      // Chunks are recognized out of order (current position first), so new segments may land anywhere:
      // take the whole sorted list when something was added.
      trLines = r.since ? (await api(`/local/transcript/${F.hash}?audio=${audioIdx}`, undefined, { timeoutMs: 15000 })).segments : r.segments;
    }
    cues = trLines;
    trComplete = r.status === 'complete';
    const info = $('trInfo');
    if (trComplete) info.textContent = `Whisper ✓ ${trLines.length}`;
    else if (r.status === 'paused') info.textContent = `Whisper ${r.progress}% ⏸ ${r.reason || ''}`;
    else info.textContent = `Whisper ${r.progress}% (${r.chunksDone}/${r.chunksTotal})`;
    info.title = r.file || '';
    if (changed) {
      renderSubs(true);
      sendCues();
    }
    if (r.status === 'none') await api(`/local/transcribe/${F.hash}`, { audio: audioIdx, from: vt() }).catch(() => {});
  } catch (e) {
    $('trInfo').textContent = 'Whisper: ' + e.message;
  }
  if (!trComplete) trTimer = setTimeout(pollTranscript, 4000);
}

function stopTranscriptPoll() {
  clearTimeout(trTimer);
  trTimer = null;
}

// After a seek the server recognizes the new place first.
function onSeekForTranscript(target) {
  if (subChoice !== 'whisper' || trComplete || !F) return;
  if (F.blob) return flushLiveAsr();
  if (Math.abs(target - lastTrFrom) < 30) return;
  lastTrFrom = target;
  api(`/local/transcribe/${F.hash}`, { audio: audioIdx, from: target }).catch(() => {});
}

// ---- unlocated file (blob): live recognition of what is playing, like tab audio on sites ----
let live = null;
async function startLiveAsr() {
  stopLiveAsr();
  $('trInfo').classList.remove('hidden');
  $('trInfo').textContent = t('pl_live_asr');
  try {
    const stream = video.captureStream();
    if (!stream.getAudioTracks().length) await once(video, 'playing');
    const cap = new PcmCapture(new MediaStream(video.captureStream().getAudioTracks()), onLiveFrame);
    await cap.start();
    live = { cap, frames: [], levels: [], t0: null, prompt: '' };
  } catch (e) {
    $('trInfo').textContent = 'ASR: ' + e.message;
  }
}
function stopLiveAsr() {
  if (live) live.cap.stop();
  live = null;
}
function flushLiveAsr() {
  if (live) Object.assign(live, { frames: [], levels: [], t0: null });
}
function onLiveFrame(frame) {
  if (!live || video.paused) return;
  if (live.t0 == null) live.t0 = vt();
  live.frames.push(frame);
  const level = rms(frame);
  live.levels.push(level);
  const ms = live.frames.length * 20;
  if (ms < 4500) return;
  const avg = live.levels.reduce((a, b) => a + b, 0) / live.levels.length;
  if (ms < 7000 && level >= avg * 0.35) return;
  const chunk = live.frames;
  const t0 = live.t0;
  const rate = video.playbackRate;
  Object.assign(live, { frames: [], levels: [], t0: null });
  if (avg < 0.003) return;
  const q = new URLSearchParams({ source: 'tab', videoId: 'file:' + F.hash });
  if (live.prompt) q.set('prompt', live.prompt.slice(-200));
  fetch(`${S.server}/transcribe?${q}`, { method: 'POST', body: encodeWav(chunk), headers: { 'content-type': 'audio/wav' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j || !j.segments || !live) return;
      live.prompt = j.text || live.prompt;
      const lines = j.segments.map((s) => ({ start: t0 + s.start * rate, end: t0 + s.end * rate, text: s.text, lang: j.language }));
      const a = lines[0]?.start ?? t0;
      const b = lines[lines.length - 1]?.end ?? t0;
      trLines = trLines.filter((l) => l.end <= a + 0.2 || l.start >= b - 0.2).concat(lines).sort((x, y) => x.start - y.start);
      cues = trLines;
      renderSubs(true);
      sendCues();
    })
    .catch(() => {});
}

// ============================================================ resume position, recent files, prefs
async function getPref(hash) {
  const k = 'pref:' + hash;
  return (await chrome.storage.local.get(k))[k] || {};
}
async function setPref(patch) {
  if (!F) return;
  const k = 'pref:' + F.hash;
  const cur = (await chrome.storage.local.get(k))[k] || {};
  chrome.storage.local.set({ [k]: { ...cur, ...patch } });
}

async function offerResume() {
  const k = 'pos:' + F.hash;
  const p = (await chrome.storage.local.get(k))[k];
  const d = dur() || (p && p.d) || 0;
  if (!p || p.t < 30 || (d && p.t > d - 60)) return;
  $('resumeText').textContent = t('pl_resume', { time: fmt(p.t) });
  $('resume').classList.remove('hidden');
  $('btnResume').onclick = async () => {
    $('resume').classList.add('hidden');
    wantPaused = false;
    await seekTo(p.t, { byUs: true });
    play();
  };
  $('btnRestart').onclick = () => {
    $('resume').classList.add('hidden');
    play();
  };
  setTimeout(() => $('resume').classList.add('hidden'), 20000);
}

let lastSaved = 0;
function savePos(force) {
  if (!F || switching) return;
  const cur = vt();
  if (!force && (Math.abs(cur - lastSaved) < 2 || cur < 1)) return;
  lastSaved = cur;
  const d = dur();
  chrome.storage.local.set({ ['pos:' + F.hash]: { t: d && cur > d - 30 ? 0 : cur, d, at: Date.now() } });
}

async function pushRecent(entry) {
  const { recentFiles = [] } = await chrome.storage.local.get('recentFiles');
  const list = [{ ...entry, openedAt: Date.now() }, ...recentFiles.filter((x) => x.hash !== entry.hash)].slice(0, 20);
  chrome.storage.local.set({ recentFiles: list });
}

async function renderRecent() {
  const { recentFiles = [] } = await chrome.storage.local.get('recentFiles');
  const ul = $('recentList');
  ul.innerHTML = '';
  if (!recentFiles.length) ul.innerHTML = `<li class="missing"><span class="m">${t('pl_recent_empty')}</span></li>`;
  const keys = recentFiles.map((f) => 'pos:' + f.hash);
  const pos = keys.length ? await chrome.storage.local.get(keys) : {};
  for (const f of recentFiles) {
    const li = document.createElement('li');
    const p = pos['pos:' + f.hash];
    const pct = p && f.duration ? Math.min(100, (p.t / f.duration) * 100) : 0;
    li.innerHTML = `<div class="n"></div><div class="m"></div><div class="p"><i style="width:${pct}%"></i></div>`;
    li.querySelector('.n').textContent = f.name;
    li.querySelector('.m').textContent = [f.duration ? fmt(f.duration) : '', f.size ? fmtSize(f.size) : '', p && p.t ? '▶ ' + fmt(p.t) : '', f.path || t('pl_recent_nopath')].filter(Boolean).join(' · ');
    if (f.path) li.onclick = () => openByHash(f.hash);
    else li.classList.add('missing');
    ul.appendChild(li);
  }
}

// ============================================================ panel commands (same set as content.js)
async function handleCmd(msg) {
  switch (msg.cmd) {
    case 'play': play(); break;
    case 'pause': pause(); break;
    case 'toggle': toggle(); break;
    case 'seekRel': await seekTo(vt() + Number(msg.value || 0), { byUs: true }); break;
    case 'seekTo': await seekTo(Number(msg.value || 0), { byUs: true }); break;
    case 'rate':
      video.playbackRate = Math.max(0.25, Math.min(2, Number(msg.value) || 1));
      $('rateSel').value = String(video.playbackRate);
      break;
    case 'duck':
      if (duckedFrom == null) duckedFrom = video.volume;
      video.volume = Math.max(0, Math.min(1, duckedFrom * (msg.value ?? 0.2)));
      break;
    case 'unduck': unduck(); break;
  }
  return { ok: true, state: state() };
}

let markDotTimer;
const editable = (el) => el instanceof HTMLElement &&
  (el.isContentEditable || el.matches('input, textarea, select, [role="textbox"]'));

async function makeMark(key) {
  if (!F || editable(document.activeElement) || !acceptMarkKey(key, performance.now())) return;
  const file = F;
  const t = vt();
  const lines = subChoice === 'off' ? [] : subChoice === 'whisper' ? trLines : cues;
  const { cue, prev, next } = markNeighbours(createCueTrack(lines), t);
  const response = await chrome.runtime.sendMessage({ type: 'cs:mark', body: {
    kind: 'video', t, text: cue?.text || '', prev: prev?.text || '', next: next?.text || '',
    source: lines.length ? (subChoice === 'whisper' ? 'asr' : 'track') : 'none',
    videoId: 'file:' + file.hash, title: file.name, url: location.href,
    lang: cue?.lang || prev?.lang || next?.lang || lines.lang || '',
  } }).catch(() => null);
  if (response?.ok && file === F) {
    const dot = $('markDot');
    clearTimeout(markDotTimer);
    dot.hidden = false;
    markDotTimer = setTimeout(() => { dot.hidden = true; }, 1000);
  }
  return response;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'panel:bye') return void unduck();
  if (msg.type === 'panel:hello' && (msg.tabId == null || msg.tabId === myTabId)) return void report();
  if (msg.type === 'player:mark' && msg.tabId === myTabId) {
    makeMark(msg.key).then(sendResponse);
    return true;
  }
  if (msg.type === 'player:cmd' && msg.tabId === myTabId) {
    handleCmd(msg).then(sendResponse);
    return true;
  }
});

// ============================================================ UI wiring
let seekDragging = false;
function bindUi() {
  $('btnPick').onclick = pickFile;
  $('fileInput').onchange = (e) => e.target.files[0] && openDropped(e.target.files[0]);
  $('subInput').onchange = (e) => e.target.files[0] && loadManualSubs(e.target.files[0]);
  $('btnPlay').onclick = toggle;
  $('btnBack').onclick = () => seekTo(vt() - 5);
  $('btnFwd').onclick = () => seekTo(vt() + 5);
  $('vol').oninput = (e) => {
    duckedFrom = null;
    video.volume = Number(e.target.value);
  };
  $('rateSel').onchange = (e) => (video.playbackRate = Number(e.target.value));
  $('subSel').onchange = (e) => selectSubs(e.target.value);
  $('btnFull').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen());
  $('btnPanel').onclick = () => chrome.sidePanel.open({ tabId: myTabId }).catch((e) => setMsg(e.message));
  video.addEventListener('click', toggle);
  video.addEventListener('dblclick', () => $('btnFull').click());

  const seek = $('seek');
  seek.addEventListener('input', () => {
    seekDragging = true;
    $('time').textContent = `${fmt((seek.value / 1000) * dur())} / ${fmt(dur())}`;
  });
  seek.addEventListener('change', () => {
    seekDragging = false;
    seekTo((seek.value / 1000) * dur());
  });

  // drag & drop: video files anywhere, subtitle files onto a playing video
  let dragDepth = 0;
  const showDrop = (on) => {
    $('drop').classList.toggle('over', on && !F);
    $('dropHint').classList.toggle('hidden', !(on && F));
  };
  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    showDrop(true);
  });
  document.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      showDrop(false);
    }
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    showDrop(false);
    const file = e.dataTransfer.files[0];
    if (file) openDropped(file).catch((err) => setMsg(err.message));
  });

  // keyboard: player keys + the extension hotkeys forwarded to the side panel (like content.js)
  let pttDown = false;
  const HOTKEYS = { KeyS: 'pause-listen', ArrowLeft: 'seek-back', KeyR: 'replay-line' };
  window.addEventListener('keydown', (e) => {
    if (!F || e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      if ((e.code === 'ArrowRight' || e.code === 'KeyM') && !e.shiftKey && !e.composedPath().some(editable)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) send({ type: 'bg:mark', key: e.code === 'KeyM' ? 'm' : 'right' });
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (!pttDown && !e.repeat) {
          pttDown = true;
          send({ type: 'cs:hotkey', key: 'ptt', phase: 'down' });
        }
      } else if (HOTKEYS[e.code]) {
        e.preventDefault();
        if (!e.repeat) send({ type: 'cs:hotkey', key: HOTKEYS[e.code], phase: 'down' });
      }
      return;
    }
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    const k = e.code;
    if (k === 'Space' || k === 'KeyK') toggle();
    else if (k === 'ArrowLeft') seekTo(vt() - 5);
    else if (k === 'ArrowRight') seekTo(vt() + 5);
    else if (k === 'ArrowUp') video.volume = Math.min(1, video.volume + 0.05);
    else if (k === 'ArrowDown') video.volume = Math.max(0, video.volume - 0.05);
    else if (k === 'KeyF') $('btnFull').click();
    else return;
    e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    if (pttDown && (e.code === 'Space' || e.key === 'Alt')) {
      pttDown = false;
      e.preventDefault();
      send({ type: 'cs:hotkey', key: 'ptt', phase: 'up' });
    }
  });
}

function showStart(msg) {
  $('start').classList.remove('hidden');
  $('stage').classList.add('hidden');
  $('startMsg').textContent = msg || '';
  renderRecent();
}
function showStage() {
  $('start').classList.add('hidden');
  $('stage').classList.remove('hidden');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function main() {
  const { settings } = await chrome.storage.local.get('settings');
  S = { ...S, ...(settings || {}) };
  setLang(S.uiLang);
  applyI18n();
  const tab = await chrome.tabs.getCurrent();
  myTabId = tab ? tab.id : null;
  bindUi();
  setInterval(report, 1000);
  setInterval(savePos, 5000);
  window.addEventListener('pagehide', () => savePos(true));
  const h = new URLSearchParams(location.search).get('h');
  if (h) openByHash(h);
  else showStart();
}

main();
