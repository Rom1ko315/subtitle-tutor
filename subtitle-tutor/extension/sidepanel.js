// Side panel: the "brain" of the extension. Tracks the main video of the active tab, keeps the
// transcript tied to video time, records the microphone (push-to-talk / hands-free VAD), talks to
// the local server (/transcribe, /chat, /tts, /proactive, ...), plays answers with video ducking.
import { t, setLang, applyI18n } from './i18n.js';
import { PcmCapture, Vad, encodeWav, Player } from './audio.js';
import { createLearning } from './learning-panel.js';
import { createReview } from './review-panel.js';
import { createPoolList } from './pool-panel.js';
import { createRepeatList } from './repeat-panel.js';
import { createTabAsr } from './tabasr.js';
import './lib/video-id.js';
import './lib/pool-match.js';
import './lib/display.js';
import './lib/conversation.js';

const $ = (id) => document.getElementById(id);
const { fileUrlVideoId, differentVideoIds, webVideoId } = globalThis.ST_VideoId;
const { addExchange, requestBody, withVoiceText } = globalThis.ST_Conversation;

// ============================================================ settings
const DEFAULTS = {
  pair: 'ru-en',
  uiLang: 'ru',
  voices: { ru: 'ru-RU-SvetlanaNeural', en: 'en-US-JennyNeural' },
  rate: 0,
  mode: 'quiet',
  questionEveryMin: 5,
  askOnPause: true,
  askOnLongLine: true,
  micMode: 'ptt',
  userSpeech: 'pause',
  autoResume: true,
  autoAsr: false,
  convSpeak: true, // «Разговор»: replies are also spoken with the English voice
  duckLevel: 0.2,
  server: 'http://127.0.0.1:8765',
  profile: 'balance',
  allLocal: false,
  routing: { translate: 'local', cleanup: 'local', segment: 'local', proactive: 'local', summarize: 'local', dictionary: 'local', chat: 'claude' },
};
let S = structuredClone(DEFAULTS);
let features = null;
let tabCaptureLagSec = 0;
let poolRetireAfter = 8;
let claudeEnabled = false;
const companion = () => features?.companionMode && S.mode === 'companion';
const proactiveEnabled = () => features?.proactive && companion();
const nativeLang = () => (S.pair === 'en-ru' ? 'en' : 'ru');
const targetLang = () => (S.pair === 'en-ru' ? 'ru' : 'en');

async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  S = { ...structuredClone(DEFAULTS), ...(settings || {}) };
  S.voices = { ...DEFAULTS.voices, ...(settings && settings.voices) };
  S.routing = { ...DEFAULTS.routing, ...(settings && settings.routing) };
  setLang(S.uiLang);
}
function saveSettings() {
  chrome.storage.local.set({ settings: S });
}
// Server-side part of the settings (routing, profile, TTS).
function pushServerSettings(extra = {}) {
  const routing = claudeEnabled ? { routing: S.routing, allLocal: S.allLocal } : {};
  return api('/settings', { ...routing, tts: { voices: S.voices, rate: S.rate }, ...extra }).catch(() => {});
}

// ============================================================ server API
const localStatusKey = (error) => {
  if (error.body?.error === 'local_unavailable') return error.body.reason === 'low_memory' ? 'local_low_memory' : 'local_down';
  if (error.body?.error === 'local_busy') return 'local_busy';
  return null;
};
const TRANSLATION_BACKOFF_MS = 30000;
let localRetryAfter = 0;
let localNotice = null;
let localNoticeVars = null; // {gb} for local_low_memory

// signal: the caller may abort; quiet: no translation notice for a local-model error (the caller words it).
async function api(path, body, { timeoutMs = 120000, raw, signal, quiet } = {}) {
  const server = S.server;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const abort = () => ctrl.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const opts = { signal: ctrl.signal };
    if (raw) Object.assign(opts, { method: 'POST', body: raw, headers: { 'content-type': 'audio/wav' } });
    else if (body !== undefined) Object.assign(opts, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const r = await fetch(server + path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.detail || j.error || `HTTP ${r.status}`), { status: r.status, body: j });
    return j;
  } catch (e) {
    const notice = localStatusKey(e);
    if (server === S.server && notice && !quiet) {
      localRetryAfter = Date.now() + TRANSLATION_BACKOFF_MS;
      localNotice = notice;
      localNoticeVars = { gb: e.body?.freeRamGb ?? '?' };
      banner('lm', t(notice, localNoticeVars));
    }
    if (e.name === 'AbortError') throw Object.assign(new Error('timeout'), { aborted: !!signal?.aborted });
    if (e instanceof TypeError) throw Object.assign(new Error(t('server_offline')), { offline: true });
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

// ============================================================ tabs / video state
let windowId = null;
let tabId = null;
const tabs = new Map();

function tabState(id) {
  if (!tabs.has(id)) {
    tabs.set(id, { frames: new Map(), mainFrame: null, url: '', title: '', videoId: null, history: [], seeks: [], lastSeek: null, ytError: null, ytVideo: null, pausedAt: 0, pausedByUser: false, askedThisPause: false });
  }
  return tabs.get(id);
}
const cur = () => (tabId != null ? tabState(tabId) : null);

// Local files: our player page carries the file fingerprint; file:// tabs are resolved through the server.
const PLAYER_URL = chrome.runtime.getURL('player.html');
const isPlayerUrl = (url) => !!url && url.startsWith(PLAYER_URL);
const fileUrlIds = new Map(); // "fileurl:<hash>" -> "file:<fingerprint>"
function videoIdFromUrl(url) {
  try {
    if (isPlayerUrl(url)) {
      const h = new URL(url).searchParams.get('h');
      return h ? 'file:' + h : 'player:none';
    }
    if (url.startsWith('file://')) {
      const id = fileUrlVideoId(url);
      return fileUrlIds.get(id) || id;
    }
    return webVideoId(url);
  } catch {
    return 'unknown';
  }
}

function mainState(ts = cur()) {
  if (!ts || ts.mainFrame == null) return null;
  const f = ts.frames.get(ts.mainFrame);
  return f && f.state;
}
// Current video time, extrapolated from the last report (the page reports every second and on every
// play/pause/seek/waiting). Not while the video waits for data, and never more than 2.5 s past a
// report: if reports stop coming, the time stops too instead of running away from the video.
const MAX_EXTRAPOLATE = 2.5;
function now(ts = cur()) {
  const s = mainState(ts);
  if (!s) return null;
  const run = s.paused || s.stalled ? 0 : Math.min(MAX_EXTRAPOLATE, Math.max(0, (Date.now() - s.wall) / 1000));
  return { ...s, t: Math.min(s.t + run * s.rate, s.d || Infinity) };
}

function pickMainFrame(ts) {
  let best = null;
  let bestScore = 0;
  for (const [fid, f] of ts.frames) {
    if (Date.now() - f.seen > 5000) continue;
    const sc = f.score * (fid === ts.mainFrame ? 1.2 : 1);
    if (sc > bestScore) {
      best = fid;
      bestScore = sc;
    }
  }
  ts.mainFrame = best;
}

function cmd(name, value) {
  const ts = cur();
  if (!ts || ts.mainFrame == null) return Promise.resolve(null);
  // Extension pages (the local player) do not receive tabs.sendMessage: address them via runtime messages.
  if (isPlayerUrl(ts.url)) return chrome.runtime.sendMessage({ type: 'player:cmd', tabId, cmd: name, value }).catch(() => null);
  return chrome.tabs.sendMessage(tabId, { type: 'cmd', cmd: name, value }, { frameId: ts.mainFrame }).catch(() => null);
}

// ============================================================ transcript store
// transcripts: videoId -> {youtube, track, dom, asr}: {lang, lines:[{start,end,text,lang?,clean?}]}
const transcripts = new Map();
// 'file' = Whisper transcript of a whole local file (made in the background by the server)
const SOURCES = ['youtube', 'track', 'dom', 'file', 'asr'];

function trStore(videoId) {
  if (!transcripts.has(videoId)) transcripts.set(videoId, {});
  return transcripts.get(videoId);
}
function activeTranscript(videoId = cur() && cur().videoId) {
  if (!videoId) return null;
  const st = trStore(videoId);
  for (const src of SOURCES) if (usable(st, src)) return { source: src, ...st[src] };
  for (const src of SOURCES) if (st[src] && st[src].lines.length) return { source: src, ...st[src] };
  return null;
}
// Text read from the page counts as subtitles only while it keeps coming and changing: a site logo
// or a player label stays the same, and lines saved earlier say nothing about whether CC is on now.
const DOM_LIVE_MS = 3 * 60 * 1000;
function usable(st, src) {
  if (!st[src] || !st[src].lines.length) return false;
  if (src !== 'dom') return true;
  return Date.now() - (st.dom.liveAt || 0) < DOM_LIVE_MS && new Set(st.dom.lines.map((l) => l.text)).size >= 3;
}
function hasSubtitles(videoId) {
  const st = trStore(videoId);
  return ['youtube', 'track', 'dom', 'file'].some((s) => usable(st, s));
}
function lineAt(time, tr = activeTranscript()) {
  if (!tr || time == null) return null;
  let hit = null;
  for (const l of tr.lines) {
    if (l.start <= time + 0.15 && l.end >= time - 0.15) hit = l;
    if (l.start > time + 0.15) break;
  }
  return hit;
}
function lastLineBefore(time, tr = activeTranscript()) {
  if (!tr || time == null) return null;
  let hit = null;
  for (const l of tr.lines) {
    if (l.start <= time) hit = l;
    else break;
  }
  return hit;
}
function currentLineText() {
  const n = now();
  if (!n) return '';
  const l = lineAt(n.t) || lastLineBefore(n.t);
  return l ? l.text : '';
}

const persistTimers = new Map();
function persistTranscript(videoId) {
  clearTimeout(persistTimers.get(videoId));
  persistTimers.set(
    videoId,
    setTimeout(() => {
      const st = trStore(videoId);
      // YouTube/track transcripts can be re-fetched; recognized audio and DOM lines are worth keeping.
      const keep = {};
      for (const src of ['dom', 'asr']) if (st[src]) keep[src] = { lang: st[src].lang, lines: st[src].lines.slice(-3000), junk: st[src].junk, v: 2 };
      chrome.storage.local.set({ ['tr:' + videoId]: keep });
    }, 2000)
  );
}
async function restoreTranscript(videoId) {
  const key = 'tr:' + videoId;
  const got = await chrome.storage.local.get(key);
  if (got[key]) {
    const st = trStore(videoId);
    for (const [src, v] of Object.entries(got[key])) {
      // page text saved before v2 may hold player menus and the site logo
      if (src === 'dom' && !v.v) continue;
      if (!st[src]) st[src] = v;
    }
  }
}

function setLines(videoId, src, lang, lines) {
  const st = trStore(videoId);
  lines = lines.filter((l) => l.text).sort((a, b) => a.start - b.start);
  st[src] = { lang: lang || detectLang(lines.map((l) => l.text).join(' ')), lines };
  if (src !== 'asr' && hasSubtitles(videoId) && asrRunning && asrVideoId === videoId) stopAsr();
  updateSourceUi();
}

// Inserts recognized lines, replacing whatever overlapped that time range.
function mergeAsrLines(videoId, newLines, lang) {
  if (!newLines.length) return;
  const st = trStore(videoId);
  if (!st.asr) st.asr = { lang, lines: [] };
  const a = newLines[0].start;
  const b = newLines[newLines.length - 1].end;
  st.asr.lines = st.asr.lines.filter((l) => l.end <= a + 0.2 || l.start >= b - 0.2).concat(newLines).sort((x, y) => x.start - y.start);
  persistTranscript(videoId);
}

function detectLang(text) {
  const c = (text.match(/[Ѐ-ӿ]/g) || []).length;
  const l = (text.match(/[A-Za-z]/g) || []).length;
  if (!c && !l) return '';
  return c >= l ? 'ru' : 'en';
}

// Video language: subtitle track language, or majority of recognized chunks, or alphabet.
const asrLangVotes = new Map();
function videoLang(videoId = cur() && cur().videoId) {
  const tr = activeTranscript(videoId);
  if (!tr) return '';
  if (tr.source === 'asr') {
    const v = asrLangVotes.get(videoId);
    if (v) return Object.entries(v).sort((a, b) => b[1] - a[1])[0][0];
  }
  return tr.lang || detectLang(tr.lines.slice(0, 50).map((l) => l.text).join(' '));
}

// ============================================================ messages from content scripts / offscreen
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type && msg.type.startsWith('cs:') && sender.tab) return onContent(msg, sender);
  if (msg.type === 'off:result') return onAsrResult(msg);
  if (msg.type === 'off:error') return onAsrError(msg);
  if (msg.type === 'off:chunk') return onAsrChunk(msg);
  if (msg.type === 'asr:lines') return onBackgroundAsr(msg);
  if (msg.type === 'off:ended') {
    asrRunning = false;
    updateSourceUi();
  }
  if (msg.type === 'bg:command') return onHotkey(msg.command, 'down');
  if (msg.type === 'learning:updated') learning.onMessage(msg);
});

function onContent(msg, sender) {
  const ts = tabState(sender.tab.id);
  const fid = sender.frameId;
  ts.url = sender.tab.url || ts.url;
  ts.title = sender.tab.title || ts.title;
  const vid = videoIdFromUrl(ts.url);
  if (vid !== ts.videoId) onVideoChanged(sender.tab.id, vid);

  switch (msg.type) {
    case 'cs:video': {
      ts.frames.set(fid, { score: msg.score, state: msg.state, isTop: msg.isTop, seen: Date.now(),
        url: msg.frameUrl, channelId: msg.channelId, channel: msg.channel });
      if (msg.file) ts.file = msg.file;
      pickMainFrame(ts);
      if (fid === ts.mainFrame && msg.state) pushHistory(ts, msg.state);
      break;
    }
    case 'cs:event': {
      const f = ts.frames.get(fid);
      if (f) Object.assign(f, { state: msg.state, seen: Date.now() });
      if (fid !== ts.mainFrame) break;
      pushHistory(ts, msg.state);
      if (msg.event === 'seek') {
        ts.seeks.push({ wall: Date.now(), from: msg.from, to: msg.to });
        if (ts.seeks.length > 20) ts.seeks.shift();
        if (Math.abs(msg.to - msg.from) > 1.5) ts.lastSeek = { from: msg.from, to: msg.to, wall: Date.now(), byUs: msg.byUs };
        if (asrRunning && asrTabId === sender.tab.id) asrConfig({ flush: true, resetPrompt: true });
      } else if (msg.event === 'pause') {
        ts.pausedAt = Date.now();
        ts.pausedByUser = !msg.byUs;
        ts.askedThisPause = false;
      } else if (msg.event === 'play') {
        ts.pausedAt = 0;
        resumeAfterReply = false;
      }
      break;
    }
    case 'cs:cues':
      setLines(ts.videoId, msg.kind === 'whisper' ? 'file' : 'track', msg.lang, msg.lines);
      break;
    case 'cs:yt':
      if (msg.videoId && 'yt:' + msg.videoId !== ts.videoId) break;
      ts.ytError = msg.error || null;
      if (msg.lines && msg.lines.length) setLines(ts.videoId, 'youtube', msg.lang, msg.lines);
      updateSourceUi();
      break;
    case 'cs:domsub': {
      const st = trStore(ts.videoId);
      if (!st.dom) st.dom = { lang: '', lines: [] };
      if (!st.dom.junk) st.dom.junk = [];
      if (st.dom.junk.includes(msg.text)) break;
      const lines = st.dom.lines;
      const last = lines[lines.length - 1];
      if (last && last.text === msg.text) break;
      const same = lines.find((l) => l.text === msg.text);
      if (same) {
        // The same line at the same moment: a replayed scene. Elsewhere in the film: a blinking
        // label (logo, menu), not a line.
        if (Math.abs(same.start - msg.time) < 5) {
          st.dom.liveAt = Date.now();
          break;
        }
        st.dom.junk.push(msg.text);
        st.dom.lines = lines.filter((l) => l.text !== msg.text);
        persistTranscript(ts.videoId);
        updateSourceUi();
        break;
      }
      st.dom.liveAt = Date.now();
      if (last && last.end > msg.time) last.end = Math.max(last.start + 0.3, msg.time);
      lines.push({ start: msg.time, end: msg.time + 4, text: msg.text });
      lines.sort((a, b) => a.start - b.start);
      st.dom.lang = detectLang(lines.slice(-30).map((l) => l.text).join(' '));
      persistTranscript(ts.videoId);
      if (asrRunning && asrVideoId === ts.videoId && usable(st, 'dom')) {
        stopAsr();
        addMsg('system', t('asr_dom_found'));
        // if the subtitles are turned off later, recognition may start again by itself
        asrAutoTried.delete(ts.videoId);
      }
      updateSourceUi();
      break;
    }
    case 'cs:hotkey':
      if (sender.tab.id === tabId) onHotkey(msg.key, msg.phase);
      break;
    case 'cs:nav':
      requestYoutube(sender.tab.id);
      break;
  }
}

function pushHistory(ts, s) {
  if (!s) return;
  ts.history.push(s);
  if (ts.history.length > 200) ts.history.splice(0, ts.history.length - 200);
}

async function onVideoChanged(id, vid) {
  const ts = tabState(id);
  ts.videoId = vid;
  ts.fileJob = null;
  if (vid.startsWith('fileurl:')) resolveFileUrl(id, ts.url);
  ts.ytError = null;
  ts.ytAsks = null;
  ts.lastSeek = null;
  await restoreTranscript(vid);
  if (id === tabId) {
    await loadChat(vid);
    updateSourceUi();
  }
  requestYoutube(id);
}

// file:///D:/movies/x.mkv opened directly in Chrome: ask the server for the file fingerprint so the
// conversation, vocabulary and background transcript are shared with the player.
async function resolveFileUrl(id, url) {
  const ts = tabState(id);
  if (id === tabId && !(await chrome.extension.isAllowedFileSchemeAccess())) banner('fileaccess', t('file_access'), 'warn');
  try {
    const p = decodeURIComponent(new URL(url).pathname).replace(/^\/([a-zA-Z]:)/, '$1');
    const info = await api('/local/open', { path: p }, { timeoutMs: 60000 });
    fileUrlIds.set(fileUrlVideoId(url), 'file:' + info.hash);
    if (ts.url === url) await onVideoChanged(id, 'file:' + info.hash);
    if (id === tabId) banner('fileurl', t('file_url_hint'), 'info', [{ label: t('open_in_player'), fn: () => openPlayer(info.hash) }]);
  } catch (e) {
    console.warn('file url resolve', e.message);
  }
}

function openPlayer(hash) {
  chrome.tabs.create({ url: PLAYER_URL + (hash ? '?h=' + hash : ''), windowId });
}

// Background Whisper transcript for local files viewed in a file:// tab (the player does this itself).
async function fileTranscriptTick() {
  const ts = cur();
  if (!ts || !ts.videoId || !ts.videoId.startsWith('file:') || isPlayerUrl(ts.url)) return;
  const st = trStore(ts.videoId);
  if (st.track && st.track.lines.length) return;
  const hash = ts.videoId.slice(5);
  try {
    if (!ts.fileJob) {
      const n = now();
      ts.fileJob = await api(`/local/transcribe/${hash}`, { audio: 0, from: n ? n.t : 0 });
    }
    if (ts.fileJob.status === 'complete' && st.file && st.file.lines.length) return;
    const r = await api(`/local/transcript/${hash}?audio=0`, undefined, { timeoutMs: 15000 });
    ts.fileJob.status = r.status;
    if (r.segments.length && (!st.file || st.file.lines.length !== r.segments.length)) setLines(ts.videoId, 'file', r.language, r.segments);
  } catch {}
}

function requestYoutube(id) {
  const ts = tabState(id);
  if (ts.videoId && ts.videoId.startsWith('yt:')) chrome.tabs.sendMessage(id, { type: 'yt:refetch' }, { frameId: 0 }).catch(() => {});
}

// ============================================================ tab-audio speech recognition
let asrRunning = false;
let asrTabId = null;
let asrVideoId = null;
let asrAutoTried = new Set();
// Capture through the "share a tab" picker, running right here in the panel (see startAsr).
const pickedAsr = createTabAsr({ onResult: (r) => onAsrResult(r), onError: (e) => onAsrError(e), onChunk: (c) => onAsrChunk(c) });
// What the recognizer has been doing, for the status line under the source chip.
let asrStat = null;

function asrConfig(msg) {
  if (pickedAsr.running()) pickedAsr.config(msg);
  else chrome.runtime.sendMessage({ type: 'off:config', target: 'offscreen', ...msg }).catch(() => {});
}

// The worker owns MSE recognition. The panel can fall back to tab capture when no audio arrives.
let streamAsr = null;
let asrStarting = false;

async function startStreamAsr(ts, id, videoId) {
  if (/^(file|fileurl|player):/.test(videoId)) return false;
  const s = { videoId, tabId: id, fragments: 0, ahead: 0 };
  streamAsr = s;
  const reply = await chrome.runtime.sendMessage({
    type: 'bg:asr-start', tabId: id, frameId: ts.mainFrame ?? 0, videoId,
  }).catch(() => null);
  if (reply?.state) onBackgroundAsr(reply.state);
  if (reply?.ok) {
    for (let i = 0; i < 20 && !s.fragments && streamAsr === s; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    if (streamAsr === s && s.fragments) return true;
  }
  if (streamAsr === s) await stopStreamAsr();
  return false;
}

async function stopStreamAsr() {
  const s = streamAsr;
  if (!s) return;
  streamAsr = null;
  await chrome.runtime.sendMessage({ type: 'bg:asr-stop', tabId: s.tabId, videoId: s.videoId }).catch(() => {});
}

function onBackgroundAsr(msg) {
  const ts = tabs.get(msg.tabId);
  const s = streamAsr;
  const own = s?.tabId === msg.tabId && s.videoId === msg.videoId;
  if (!s && msg.overlay && msg.fragments && asrRunning && asrTabId === msg.tabId && asrVideoId === msg.videoId) {
    void stopAsr();
  }
  if (own && msg.status === 'stopped') {
    streamAsr = null;
    asrRunning = false;
    asrTabId = asrVideoId = null;
    updateSourceUi();
    return;
  }
  if (own) {
    s.fragments = Math.max(s.fragments, msg.fragments);
    s.ahead = msg.ahead;
    if (asrStat) {
      asrStat.replyAt = Date.now();
      asrStat.error = msg.status === 'offline' ? 'offline' : msg.error || '';
      if (asrStat.error) asrStat.errorAt = Date.now();
    }
  }
  if (ts?.videoId === msg.videoId && msg.lines.length) onStreamLines(ts, msg.lines, msg.lang);
}

// Lines come with their exact video time, usually well before playback reaches them.
function onStreamLines(ts, lines, lang) {
  const st = trStore(ts.videoId);
  if (!st.asr) st.asr = { lang, lines: [] };
  // already one sentence per line with exact times: the cleanup pass must not join them
  const key = (l) => JSON.stringify([l.start, l.end, l.text]);
  const seen = new Set(st.asr.lines.map(key));
  const add = lines.filter((l) => !seen.has(key(l)))
    .map((l) => ({ start: l.start, end: l.end, text: l.text, lang: l.lang || lang || 'en', clean: true }));
  if (!add.length) return;
  // a new line replaces the old version it mostly covers (the rule of replaceCueLines in lib/cues.js)
  const covers = (l, x) => Math.min(l.end, x.end) - Math.max(l.start, x.start) > 0.5 * Math.max(0, x.end - x.start);
  for (const l of add) st.asr.lines = st.asr.lines.filter((x) => !covers(l, x));
  st.asr.lines = st.asr.lines.concat(add).sort((a, b) => a.start - b.start);
  persistTranscript(ts.videoId);
  const votes = asrLangVotes.get(ts.videoId) || {};
  for (const l of add) votes[l.lang] = (votes[l.lang] || 0) + l.text.length;
  asrLangVotes.set(ts.videoId, votes);
  if (asrStat && asrVideoId === ts.videoId) {
    asrStat.phrases += add.length;
    asrStat.lastText = add[add.length - 1].text;
    asrStat.phraseAt = Date.now();
  }
  updateSourceUi();
}

async function startAsr(fromUser = false) {
  if (asrStarting || asrRunning) return;
  asrStarting = true;
  try {
    await startAvailableAsr(fromUser);
  } finally {
    asrStarting = false;
  }
}

function markAsrRunning(id, videoId) {
  asrRunning = true;
  asrTabId = id;
  asrVideoId = videoId;
  asrStat = { startedAt: Date.now(), chunkAt: 0, soundAt: 0, replyAt: 0, phraseAt: 0, phrases: 0, lastText: '', error: '', errorAt: 0 };
  clearBanner('asr');
}

async function startAvailableAsr(fromUser) {
  const ts = cur();
  const id = tabId;
  const videoId = ts?.videoId;
  if (!videoId) return;
  const foundStream = await startStreamAsr(ts, id, videoId);
  if (id !== tabId || videoId !== ts.videoId) {
    if (foundStream) await stopStreamAsr();
    return;
  }
  if (foundStream) {
    markAsrRunning(id, videoId);
    updateSourceUi();
    return;
  }
  try {
    let streamId = null;
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (e) {
      if (/active stream/i.test(e.message)) await chrome.runtime.sendMessage({ type: 'bg:capture-stop' });
      // Let the service worker try (it may hold the user-invocation grant).
    }
    const r = await chrome.runtime.sendMessage({ type: 'bg:capture-start', tabId, streamId, server: S.server, videoId: ts.videoId });
    if (!r || !r.ok) {
      const err = (r && r.error) || 'capture failed';
      // Chrome allows tabCapture only after the extension icon (or Alt+S) was used on that tab.
      // A click in the panel does not count, but it can open Chrome's "share a tab" picker.
      if (!fromUser || !/not been invoked|activeTab|Chrome pages/i.test(err)) throw new Error(err);
      await startPickedAsr(ts);
    }
    markAsrRunning(id, videoId);
  } catch (e) {
    asrRunning = false;
    const why = /not been invoked|activeTab|Chrome pages/i.test(e.message) ? t('asr_need_click') : e.message;
    if (fromUser) banner('asr', t('asr_failed') + why, 'err', [{ label: t('asr_start'), fn: () => startAsr(true) }]);
    else banner('asr', t('asr_failed') + why, 'warn', [{ label: t('asr_start'), fn: () => startAsr(true) }]);
  }
  updateSourceUi();
}

async function startPickedAsr(ts) {
  banner('asr', t('asr_pick'), 'info');
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser', frameRate: 1, width: 320 },
      audio: { suppressLocalAudioPlayback: false },
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'exclude',
      systemAudio: 'exclude',
      monitorTypeSurfaces: 'exclude',
    });
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? t('asr_pick_cancel') : e.message);
  }
  // Only the sound is needed (the tab keeps playing it to the speakers by itself). The video track
  // stays alive at 1 fps: stopping it may end the whole capture.
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((tr) => tr.stop());
    throw new Error(t('asr_pick_noaudio'));
  }
  await chrome.runtime.sendMessage({ type: 'bg:capture-stop' }).catch(() => {});
  await pickedAsr.start(stream, {
    server: S.server, videoId: ts.videoId, tabId, playback: false,
    onEnded: () => {
      asrRunning = false;
      updateSourceUi();
    },
  });
}

async function stopAsr() {
  asrRunning = false;
  asrTabId = asrVideoId = null;
  await stopStreamAsr();
  await pickedAsr.stop();
  await chrome.runtime.sendMessage({ type: 'bg:capture-stop' }).catch(() => {});
  updateSourceUi();
}

function onAsrChunk({ silent }) {
  if (!asrStat) return;
  asrStat.chunkAt = Date.now();
  if (!silent) asrStat.soundAt = Date.now();
}

function onAsrResult({ tabId: tid, videoId, startWall, endWall, result }) {
  const ts = tabState(tid);
  if (asrStat && result) {
    asrStat.replyAt = Date.now();
    asrStat.error = '';
    const text = (result.text || '').trim();
    if (text) {
      asrStat.phrases++;
      asrStat.lastText = text;
      asrStat.phraseAt = Date.now();
    }
  }
  if (!result?.segments?.length || !ts.videoId || differentVideoIds(videoId, ts.videoId, fileUrlIds)) return;
  // Drop chunks that span a seek: their audio belongs to two different places.
  if (ts.seeks.some((s) => s.wall >= startWall - 300 && s.wall <= endWall + 300)) return;
  // ...and chunks during which the video stood still waiting for data: wall time and video time
  // drift apart there, so the text would land at the wrong moment.
  if (ts.history.some((h) => h.stalled && h.wall >= startWall - 300 && h.wall <= endWall + 300)) return;
  const snap = [...ts.history].reverse().find((h) => h.wall <= startWall) || ts.history[0];
  if (!snap) return;
  const rate = snap.rate || 1;
  const t0 = snap.paused || snap.stalled ? snap.t : snap.t + ((startWall - snap.wall) / 1000) * rate;
  const lines = result.segments.map((s) => ({ start: t0 + s.start * rate, end: t0 + s.end * rate, text: s.text, lang: result.language }));
  mergeAsrLines(ts.videoId, lines, result.language);
  const frame = ts.frames.get(ts.mainFrame);
  if (frame?.url) {
    chrome.tabs.sendMessage(tid, { type: 'mark:capture-lines', url: frame.url, lines, lag: tabCaptureLagSec },
      { frameId: ts.mainFrame }).catch(() => {});
  }
  const votes = asrLangVotes.get(ts.videoId) || {};
  votes[result.language] = (votes[result.language] || 0) + result.text.length;
  asrLangVotes.set(ts.videoId, votes);
  updateSourceUi();
}

function onAsrError({ error }) {
  if (asrStat) {
    asrStat.error = /offline|fetch/i.test(error) ? 'offline' : error;
    asrStat.errorAt = Date.now();
  }
  if (/offline|fetch/i.test(error)) return;
  console.warn('ASR chunk error', error);
}

function renderAsrStatus() {
  const row = $('asrRow');
  row.classList.toggle('hidden', !asrRunning || !asrStat);
  if (!asrRunning || !asrStat) return;
  const s = asrStat;
  const nowMs = Date.now();
  const n = now();
  let cls = 'wait';
  let text;
  if (s.error && nowMs - s.errorAt < 20000) {
    cls = 'bad';
    text = s.error === 'offline' ? t('asr_st_offline') : t('asr_st_err', { e: s.error });
  } else if (streamAsr) {
    const ahead = Math.round(streamAsr.ahead);
    cls = ahead > 2 ? 'ok' : 'wait';
    text = ahead > 2 ? t('asr_st_ahead', { n: ahead }) : t('asr_st_catchup');
  } else if (n && n.paused) {
    cls = '';
    text = t('asr_st_paused');
  } else if (s.phrases && nowMs - s.phraseAt < 30000) {
    cls = 'ok';
    text = t('asr_st_ok', { n: s.phrases });
  } else if (s.soundAt && nowMs - s.soundAt < 15000) {
    cls = 'ok';
    // the server answers, but with empty text
    text = s.replyAt && nowMs - s.replyAt < 15000 ? t('asr_st_nospeech') : t('asr_st_hearing');
  } else if (nowMs - s.startedAt < 10000 && !s.chunkAt) {
    text = t('asr_st_starting');
  } else {
    text = t('asr_st_silent');
  }
  $('asrStatus').className = 'asr-status ' + cls;
  $('asrStatusText').textContent = text;
  $('asrStatus').title = text;
}

// Periodic cleanup of recognized text with the local model (punctuation, joining fragments).
async function cleanupAsr() {
  const ts = cur();
  if (!ts || !ts.videoId) return;
  const st = trStore(ts.videoId);
  if (!st.asr) return;
  const n = now();
  const todo = st.asr.lines.filter((l) => !l.clean && (!n || l.end < n.t - 2)).slice(0, 12);
  if (todo.length < 4) return;
  try {
    const r = await api('/cleanup', { lines: todo.map((l) => ({ start: l.start, text: l.text })) }, { timeoutMs: 40000 });
    const byStart = new Map(r.lines.map((l) => [Number(l.start).toFixed(1), l.text]));
    let kept = null;
    for (const l of todo) {
      const key = Number(l.start).toFixed(1);
      if (byStart.has(key)) {
        l.text = byStart.get(key);
        kept = l;
      } else if (r.provider !== 'rules') {
        l.text = ''; // merged into an earlier line, which now lasts until this one's end
        if (kept) kept.end = Math.max(kept.end, l.end);
      }
      l.clean = true;
    }
    st.asr.lines = st.asr.lines.filter((l) => l.text);
    persistTranscript(ts.videoId);
  } catch {}
}

// ============================================================ chat history (one conversation per video)
let chat = [];
let chatVideo = null;
async function loadChat(videoId) {
  chatVideo = videoId;
  const key = 'chat:' + videoId;
  const got = await chrome.storage.local.get(key);
  chat = got[key] || [];
  renderChat();
}
let chatSaveTimer = null;
function saveChat() {
  clearTimeout(chatSaveTimer);
  const key = 'chat:' + chatVideo;
  const data = chat.slice(-300);
  chatSaveTimer = setTimeout(() => chatVideo && chrome.storage.local.set({ [key]: data }), 500);
}

function addMsg(role, text, extra = {}) {
  const m = { role, text, ts: Date.now(), ...extra };
  chat.push(m);
  appendMsg(m);
  saveChat();
  return m;
}

function renderChat() {
  $('chat').innerHTML = '';
  (conv.on ? conv.turns : chat).forEach(appendMsg);
  updateChatBusy();
}

function appendMsg(m) {
  if (m.role !== 'system') document.body.classList.add('chat-busy');
  const el = document.createElement('div');
  el.className = `msg ${m.role}${m.card ? ' card' : ''}`;
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = m.text;
  el.appendChild(body);
  if (m.role !== 'system') {
    const meta = document.createElement('div');
    meta.className = 'meta';
    if (m.provider) {
      const who = document.createElement('span');
      who.className = 'who ' + m.provider;
      who.textContent = m.provider === 'gemma' ? 'Gemma' : m.provider === 'claude' ? 'Claude' : m.provider;
      meta.appendChild(who);
    }
    if (m.voice && m.voice.language) {
      const v = document.createElement('span');
      v.textContent = '🎤 ' + m.voice.language.toUpperCase();
      meta.appendChild(v);
    }
    if (m.role === 'assistant' && (m.say || m.text)) {
      const b = document.createElement('button');
      b.textContent = '🔊';
      b.title = 'Повторить';
      b.onclick = () => speak(m.say && m.say.length ? m.say : m.text);
      meta.appendChild(b);
    }
    el.appendChild(meta);
  }
  $('chat').appendChild(el);
  $('chat').scrollTop = $('chat').scrollHeight;
}

// ============================================================ activity indicator
let activity = 'idle';
function setActivity(a) {
  activity = a;
  $('activity').className = 'activity ' + a;
  $('activityText').textContent = t('status_' + a);
}

// ============================================================ speaking (TTS) with ducking
let resumeAfterReply = false;
const player = new Player({
  onStart: () => {
    setActivity('speaking');
    cmd('duck', S.duckLevel);
    vad.extraDb = 10;
  },
  onEnd: (interrupted) => {
    cmd('unduck');
    vad.extraDb = 0;
    if (activity === 'speaking') setActivity('idle');
    if (!interrupted) afterSpeech();
  },
});
let pendingAfterSpeech = [];
function afterSpeech() {
  const acts = pendingAfterSpeech;
  pendingAfterSpeech = [];
  for (const a of acts) a();
}

// still(): false when the reply no longer matters (the conversation was closed meanwhile).
async function speak(say, { still } = {}) {
  try {
    const body = { segments: say, voices: S.voices, rate: S.rate, nativeLang: nativeLang() };
    let r;
    // The server may be restarting (start.bat closed and opened again): wait for it a little.
    for (let attempt = 0; ; attempt++) {
      try {
        r = await api('/tts', body, { timeoutMs: 40000 });
        break;
      } catch (e) {
        if (!e.offline || attempt >= 4) throw e;
        await new Promise((res) => setTimeout(res, 3000));
      }
    }
    if (activity === 'listening') return; // user started talking meanwhile
    if (still && !still()) return;
    await player.play(r.audio);
  } catch (e) {
    if (activity === 'speaking') setActivity('idle');
    addMsg('system', t('error') + 'TTS: ' + e.message);
    afterSpeech();
  }
}

// ============================================================ microphone
let micStream = null;
let micCapture = null;
let micIdleTimer = null;
const vad = new Vad();
let rec = null; // {mode: 'ptt'|'auto'|'hands', frames: []}
let handsFree = false;

async function ensureMic() {
  clearTimeout(micIdleTimer);
  if (micCapture) return true;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    banner('mic', t('mic_denied'), 'err', [{ label: '🎤', fn: () => chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') }) }]);
    return false;
  }
  clearBanner('mic');
  micCapture = new PcmCapture(micStream, onMicFrame);
  await micCapture.start();
  return true;
}
function releaseMicLater() {
  clearTimeout(micIdleTimer);
  if (handsFree) return;
  micIdleTimer = setTimeout(async () => {
    if (rec || handsFree) return;
    await micCapture?.stop();
    micStream?.getTracks().forEach((tr) => tr.stop());
    micCapture = null;
    micStream = null;
  }, 120000);
}

function onMicFrame(frame) {
  if (rec && rec.mode === 'ptt') {
    rec.frames.push(frame);
    return;
  }
  if (!rec && !handsFree) return;
  const ev = vad.feed(frame);
  if (ev === 'start') {
    if (!rec) rec = { mode: 'hands', frames: [] };
    onUserSpeechStart();
  } else if (ev === 'end') {
    const frames = vad.take();
    const mode = rec && rec.mode;
    rec = null;
    finishUtterance(frames, mode);
  } else if (ev === 'cancel') {
    vad.take();
    if (rec && rec.mode === 'hands') rec = null;
    if (activity === 'listening') setActivity('idle');
  }
}

// User started talking: Claude stops (interruption), the video pauses or gets quieter.
let pausedForUser = false;
// The mode an utterance started in: null = ordinary chat, else the conversation session.
let utteranceConv = null;
const markUtteranceStart = () => { utteranceConv = conv.on ? conv.session : null; };

async function onUserSpeechStart() {
  markUtteranceStart();
  player.stop();
  pendingAfterSpeech = [];
  setActivity('listening');
  const n = now();
  if (n && !n.paused) {
    if (companion() && S.userSpeech === 'pause') {
      await cmd('pause');
      pausedForUser = true;
      resumeAfterReply = true;
    } else if (S.userSpeech === 'duck') cmd('duck', S.duckLevel);
  }
}

async function startRecording(mode) {
  if (rec && rec.mode === 'ptt') return;
  if (!(await ensureMic())) return;
  if (mode === 'ptt') {
    rec = { mode: 'ptt', frames: [] };
    onUserSpeechStart();
  } else {
    // 'auto': wait for speech, stop at silence (Alt+S)
    rec = { mode: 'auto', frames: [] };
    markUtteranceStart();
    vad.speaking = false;
    setActivity('listening');
    setTimeout(() => {
      if (rec && rec.mode === 'auto' && !vad.speaking) {
        rec = null;
        setActivity('idle');
        releaseMicLater();
      }
    }, 8000);
  }
  $('btnMic').classList.add('rec');
}

function stopRecording() {
  $('btnMic').classList.remove('rec');
  if (!rec) return;
  const r = rec;
  rec = null;
  if (r.mode === 'ptt') finishUtterance(r.frames, 'ptt');
}

async function finishUtterance(frames, mode) {
  const startedIn = utteranceConv;
  $('btnMic').classList.remove('rec');
  if (S.userSpeech === 'duck') cmd('unduck');
  releaseMicLater();
  const dur = frames.length * 0.02;
  if (dur < 0.35) {
    setActivity('idle');
    return maybeResume();
  }
  setActivity('recognizing');
  try {
    const wav = encodeWav(frames);
    const r = await api('/transcribe?source=mic', null, { raw: wav, timeoutMs: 60000 });
    const text = (r.text || '').trim();
    if (!text || text.replace(/[\s.,!?…-]/g, '').length < 2) {
      setActivity('idle');
      return maybeResume();
    }
    const voice = { language: r.language, uncertainWords: r.uncertain_words || [] };
    // «Разговор»: the text waits in the field; the ordinary chat sends it by itself, as before. Speech that
    // started in a conversation (even one ended meanwhile) or whose mode changed is never sent by itself.
    if (startedIn === null && !conv.on) await sendChat(text, { voice });
    else putVoiceText(text, voice);
  } catch (e) {
    setActivity('idle');
    addMsg('system', t('error') + e.message);
  }
}

// «Разговор»: recognized speech is never sent by itself (hands-free too): it waits in the field, with
// «Проверь и нажми Enter» and a highlighted ➤, until it is sent or the field is emptied.
let pendingVoice = null;
function putVoiceText(text, voice) {
  const box = $('text');
  box.value = withVoiceText(box.value, text);
  box.dispatchEvent(new Event('input'));
  box.focus();
  pendingVoice = voice;
  renderVoiceHint();
  setActivity('idle');
}

function renderVoiceHint() {
  const waiting = conv.on && pendingVoice != null;
  $('convHint').classList.toggle('hidden', !waiting);
  $('btnSend').classList.toggle('ready', waiting);
}

function maybeResume() {
  if (S.autoResume && resumeAfterReply) {
    resumeAfterReply = false;
    pausedForUser = false;
    cmd('play');
  }
}

// ============================================================ conversation
function buildContext() {
  const ts = cur();
  const n = now();
  const tr = activeTranscript();
  const time = n ? n.t : 0;
  const lines = tr ? tr.lines : [];
  const win = lines.filter((l) => l.end >= time - 60 && l.start <= time + 10).slice(-60).map(({ start, end, text }) => ({ start, end, text }));
  const curLine = lineAt(time) || lastLineBefore(time);
  const summarizedUntil = (ts && summaryMark.get(ts.videoId)) || 0;
  const older = lines.filter((l) => l.start >= summarizedUntil && l.end < time - 60).slice(-400).map(({ start, end, text }) => ({ start, end, text }));
  let site = '';
  try {
    site = ts.videoId && ts.videoId.startsWith('file:') ? 'local video file' : new URL(ts.url).hostname.replace(/^www\./, '');
  } catch {}
  const seek = ts && ts.lastSeek && Date.now() - ts.lastSeek.wall < 120000 ? { from: ts.lastSeek.from, to: ts.lastSeek.to } : null;
  return {
    time, duration: n ? n.d : 0, paused: n ? n.paused : true, rate: n ? n.rate : 1,
    videoLang: videoLang(), source: tr ? tr.source : null, site, transcript: win,
    currentLine: curLine ? curLine.text : '', seek, older,
  };
}
const summaryMark = new Map();

function langBody(extra) {
  const ts = cur();
  return { videoId: (ts && ts.videoId) || 'default', pageTitle: (ts && ts.title) || '', nativeLang: nativeLang(), targetLang: targetLang(), ...extra };
}

let inFlight = 0;
async function sendChat(text, { voice } = {}) {
  addMsg('user', text, { voice });
  setActivity('thinking');
  inFlight++;
  lastInteraction = Date.now();
  try {
    const r = await api('/chat', langBody({ message: text, context: buildContext(), voice }));
    const ts = cur();
    if (ts && r.summarizedUntil) summaryMark.set(ts.videoId, r.summarizedUntil);
    handleReply(r, { resume: true });
  } catch (e) {
    setActivity('idle');
    if (!localStatusKey(e)) addMsg('system', t('error') + e.message);
    maybeResume();
  } finally {
    inFlight--;
  }
}

function handleReply(r, { resume = false, proactive = false } = {}) {
  addMsg('assistant', r.show, { provider: r.provider, say: r.say });
  setProvider(r.provider);
  if (r.fallback === 'claude_unavailable') banner('fallback', t('claude_unavailable'), 'warn');
  else clearBanner('fallback');

  let explicitPause = false;
  const later = [];
  for (const a of r.actions || []) {
    if (a.type === 'seek_relative') cmd('seekRel', a.seconds);
    else if (a.type === 'seek_to') cmd('seekTo', a.time);
    else if (a.type === 'set_rate') cmd('rate', a.rate);
    else if (a.type === 'pause') {
      explicitPause = true;
      cmd('pause');
    } else if (a.type === 'play') later.push(() => cmd('play'));
    else if (a.type === 'replay_line') later.push(() => replayLine());
    else if (a.type === 'open_assessment') later.push(() => learning.openAssessment());
  }
  if (later.length) resumeAfterReply = false;
  if (explicitPause) resumeAfterReply = false;
  if (resume && !later.length && !explicitPause) later.push(() => maybeResume());
  if (proactive) resumeAfterReply = true; // after the user answers, the video continues
  pendingAfterSpeech = later;
  if (r.say && r.say.length) speak(r.say);
  else {
    setActivity('idle');
    afterSpeech();
  }
}

// ============================================================ «Разговор» (Task 12)
// Lives only in this panel's memory: leaving the mode or closing the panel ends it, nothing is saved.
// The history (≤12 turns) goes to POST /conversation with every turn; «💡» stays on the legacy /chat.
const conv = { on: false, history: [], turns: [], scene: null, session: 0, request: null };

function renderConversation() {
  document.body.classList.toggle('conv-on', conv.on);
  $('convBar').classList.toggle('hidden', !conv.on);
  $('btnConv').classList.toggle('on', conv.on);
  $('text').placeholder = t(conv.on ? 'conv_placeholder' : 'placeholder');
  $('convScene').checked = !!conv.scene;
  $('convSceneLabel').textContent = conv.scene?.line ? t('conv_scene_mark', { line: conv.scene.line }) : t('conv_scene');
  $('convSpeak').checked = S.convSpeak !== false;
  renderVoiceHint();
  renderChat();
}

// scene: null | {latest: true} | {markId, line} (from the review). Entering again only changes the scene.
// A review scene shows its full line in the view (a local line: never in the history, never saved).
function startConversation(scene = null) {
  if (!conv.on) Object.assign(conv, { on: true, history: [], turns: [], scene: null, session: conv.session + 1 });
  if (scene) conv.scene = scene;
  renderConversation();
  if (scene?.line) convTurn({ role: 'system', text: t('conv_scene_line', { line: scene.line }) });
  $('text').focus();
}

// ✕ or a second 💬: the pending reply is dropped (request aborted, no late voice), the status goes back.
function endConversation() {
  conv.request?.abort();
  player.stop();
  pendingVoice = null;
  clearBanner('conv');
  if (activity === 'thinking' || activity === 'speaking') setActivity('idle');
  Object.assign(conv, { on: false, history: [], turns: [], scene: null, session: conv.session + 1, request: null });
  renderConversation();
}

function convTurn(m) {
  conv.turns.push(m);
  if (conv.turns.length > 200) conv.turns.shift();
  appendMsg(m);
}

async function sendConversation(text) {
  const session = conv.session;
  const body = requestBody(conv.history, text, conv.scene);
  const turn = { role: 'user', text };
  convTurn(turn);
  setActivity('thinking');
  lastInteraction = Date.now();
  const request = new AbortController();
  conv.request = request;
  try {
    // The server may ask the model twice; its local-model errors get the conversation's own notice.
    const r = await api('/conversation', body, { timeoutMs: 90_000, signal: request.signal, quiet: true });
    if (session !== conv.session) return;
    clearBanner('conv');
    const reply = String(r.reply || '').trim();
    setActivity('idle');
    if (!reply) return;
    conv.history = addExchange(conv.history, text, reply);
    const say = [{ lang: 'en', text: reply }];
    convTurn({ role: 'assistant', text: reply, say });
    if (S.convSpeak !== false) speak(say, { still: () => session === conv.session });
  } catch (e) {
    if (session !== conv.session) return;
    setActivity('idle');
    banner('conv', e.offline ? t('server_offline') : t('conv_failed'), 'warn');
    // The turn did not happen: the text goes back to an empty field, to send again.
    if (!$('text').value.trim()) {
      conv.turns = conv.turns.filter((m) => m !== turn);
      renderChat();
      $('text').value = text;
      $('text').dispatchEvent(new Event('input'));
      $('text').focus();
    }
  } finally {
    if (conv.request === request) conv.request = null;
  }
}

function setProvider(p) {
  $('provider').textContent = p === 'gemma' ? 'Gemma' : p === 'claude' ? 'Claude' : p === 'rules' ? '—' : p || '—';
  $('provider').className = p || '';
}

async function replayLine() {
  const n = now();
  if (!n) return;
  const l = lineAt(n.t) || lastLineBefore(n.t);
  if (l && n.t - l.start < 30) await cmd('seekTo', Math.max(0, l.start - 0.3));
  else await cmd('seekRel', -5);
  cmd('play');
}

function explainPrompt(line) {
  return nativeLang() === 'ru' ? `Объясни фразу из видео: «${line}»` : `Explain this line from the video: "${line}"`;
}

async function translateLine() {
  const line = currentLineText();
  if (!line) return addMsg('system', t('no_line'));
  const from = detectLang(line) || videoLang() || targetLang();
  const to = from === targetLang() ? nativeLang() : targetLang();
  setActivity('thinking');
  try {
    const r = await api('/translate', { text: line, from, to });
    addMsg('assistant', `🌐 ${line}\n→ ${r.text}`, { provider: r.provider, card: true, say: [{ lang: to, text: r.text }] });
    setProvider(r.provider);
  } catch (e) {
    if (!localStatusKey(e)) addMsg('system', t('error') + e.message);
  } finally {
    setActivity('idle');
  }
}

// ============================================================ "Companion" mode: proactive questions
let lastQuestionAt = Date.now();
let lastInteraction = Date.now();
let lastLongLineKey = null;

async function askProactive(trigger, { pauseFirst = false } = {}) {
  if (!proactiveEnabled() || inFlight || activity !== 'idle' || rec) return;
  lastQuestionAt = Date.now();
  inFlight++;
  let pausedHere = false;
  try {
    if (pauseFirst) {
      const n = now();
      if (n && !n.paused) {
        await cmd('pause');
        pausedHere = true;
      }
    }
    if (!proactiveEnabled()) return setActivity('idle');
    setActivity('thinking');
    const r = await api('/proactive', langBody({ trigger, context: buildContext() }));
    // paused by the user while the question was being prepared
    if (!proactiveEnabled() || r.skipped) return setActivity('idle');
    handleReply(r, { proactive: pauseFirst });
    pausedHere = false;
  } catch (e) {
    setActivity('idle');
  } finally {
    if (pausedHere) cmd('play');
    inFlight--;
  }
}

// "Claude paused" (quiet mode): stops talking right away and takes no initiative (no questions,
// no pauses of its own) until resumed; questions from the user are still answered.
function toggleHush() {
  if (!features?.companionMode) return;
  S.mode = S.mode === 'companion' ? 'quiet' : 'companion';
  saveSettings();
  renderMode();
  lastQuestionAt = Date.now();
  if (S.mode === 'companion') return;
  player.stop();
  pendingAfterSpeech = [];
  if (activity === 'speaking' || activity === 'thinking') setActivity('idle');
  // the video was paused for Claude's own question: let it play on
  if (resumeAfterReply) {
    resumeAfterReply = false;
    cmd('play');
  }
}

function proactiveTick() {
  if (!proactiveEnabled() || activity !== 'idle' || inFlight || rec) return;
  const ts = cur();
  const n = now();
  if (!ts || !n || !activeTranscript()) return;
  const gap = Date.now() - lastQuestionAt;
  if (gap < 90000 || Date.now() - lastInteraction < 20000) return;
  // 1) the user paused the video and stays silent
  if (S.askOnPause && n.paused && ts.pausedByUser && ts.pausedAt && !ts.askedThisPause && Date.now() - ts.pausedAt > 4000) {
    ts.askedThisPause = true;
    return askProactive('pause');
  }
  if (n.paused) return;
  // 2) a character just finished a long line
  if (S.askOnLongLine) {
    const l = lastLineBefore(n.t);
    if (l && l.end < n.t && n.t - l.end < 1.5 && (l.text.length > 90 || l.end - l.start > 6) && lastLongLineKey !== l.start) {
      lastLongLineKey = l.start;
      if (gap > 3 * 60000) return askProactive('long_line', { pauseFirst: true });
    }
  }
  // 3) every N minutes
  if (gap > S.questionEveryMin * 60000) askProactive('timer', { pauseFirst: true });
}

// ============================================================ hotkeys
let lastHotkey = { key: null, at: 0 };
function onHotkey(key, phase) {
  if (key === 'mark' && phase === 'down') {
    chrome.runtime.sendMessage({ type: 'bg:mark' }).catch(() => {});
    return;
  }
  if (phase === 'down' && key !== 'ptt') {
    if (lastHotkey.key === key && Date.now() - lastHotkey.at < 350) return; // command + content script
    lastHotkey = { key, at: Date.now() };
  }
  lastInteraction = Date.now();
  switch (key) {
    case 'pause-listen':
      if (rec) return stopRecording();
      cmd('pause');
      player.stop();
      startRecording('auto');
      break;
    case 'seek-back':
      cmd('seekRel', -5);
      break;
    case 'replay-line':
      replayLine();
      break;
    case 'ptt':
      if (phase === 'down') startRecording('ptt');
      else stopRecording();
      break;
  }
}

// ============================================================ UI: banners, status, subtitle line
const banners = new Map();
function banner(id, text, kind = 'warn', buttons = []) {
  banners.set(id, { text, kind, buttons });
  renderBanners();
}
function clearBanner(id) {
  if (banners.delete(id)) renderBanners();
}
function renderBanners() {
  const box = $('banners');
  box.innerHTML = '';
  for (const [, b] of banners) {
    const el = document.createElement('div');
    el.className = 'banner ' + b.kind;
    el.textContent = b.text;
    for (const btn of b.buttons) {
      const x = document.createElement('button');
      x.textContent = btn.label;
      x.onclick = btn.fn;
      el.appendChild(x);
    }
    box.appendChild(el);
  }
}

function updateSourceUi() {
  const ts = cur();
  const tr = activeTranscript();
  // lines kept from earlier (e.g. page subtitles that stopped coming) are not a current source
  const src = tr && usable(trStore(ts.videoId), tr.source) ? tr.source : null;
  $('source').textContent = src ? t('src_' + src) + (src === 'asr' && asrRunning ? ' ●' : '') : asrRunning ? t('asr_on') : t('src_none');
  $('videoLang').textContent = (videoLang() || '—').toUpperCase();
  $('btnAsr').textContent = asrRunning ? t('asr_stop') : t('asr_start');
  $('btnAsr').classList.toggle('hidden', !!(ts && ts.videoId && hasSubtitles(ts.videoId)) && !asrRunning);
  if (ts && ts.ytError === 'need_cc' && !hasSubtitles(ts.videoId)) banner('yt', t('need_cc'), 'info');
  else clearBanner('yt');
  renderAsrStatus();
}

// ---- transcript pane: recent lines up to the current moment, the line being spoken highlighted ----
const PANE_LINES = 40;
let lastSubText = null; // null = redraw the pane on the next tick
let paneKey = null;
let paneFollow = true; // keep the newest line in view; off while the user scrolls back

function renderSubline() {
  const box = $('subline');
  const n = now();
  const ts = cur();
  if (!ts || ts.mainFrame == null) {
    if (paneKey !== '__none') {
      box.innerHTML = `<div class="ln empty">${escapeHtml(t('no_video'))}</div>`;
      paneKey = '__none';
    }
    return;
  }
  const tr = activeTranscript();
  const time = n ? n.t : null;
  let last = -1;
  if (tr && time != null) {
    for (let i = 0; i < tr.lines.length; i++) {
      if (tr.lines[i].start > time + 0.15) break;
      last = i;
    }
  }
  const lines = tr && last >= 0 ? tr.lines.slice(Math.max(0, last - PANE_LINES + 1), last + 1) : [];
  // lines can change in place (recognized text gets cleaned up): the texts are part of the key
  const key = `${ts.videoId}|${tr ? tr.source : ''}|${last}|${lines.map((l) => l.text).join('\n')}`;
  if (key !== paneKey || lastSubText === null) {
    paneKey = key;
    lastSubText = '';
    drawPane(box, lines, [tabId, ts.videoId, tr?.source], last - lines.length + 1);
  }
  highlightPane(box, lines, time);
  requestTranslations(tr, lines, last);
}

function drawPane(box, lines, source, first) {
  box.innerHTML = '';
  const lang = poolMatcher ? videoLang() : '';
  lines.forEach((l, i) => {
    const el = document.createElement('div');
    el.className = 'ln';
    el.dataset.text = l.text;
    el.dataset.cue = JSON.stringify([...source, first + i, l.start, l.text, transTo(l.text)]);
    el.title = t('pane_trans_line');
    // pool terms met again: English lines only
    const ranges = poolMatcher && /^en(?:-|$)/i.test(l.lang || lang) ? poolMatcher.match(l.text) : [];
    let at = 0;
    for (const part of l.text.split(/(\s+)/)) {
      const from = at;
      at += part.length;
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        el.append(...poolNodes(part, from, ranges));
        continue;
      }
      const w = document.createElement('span');
      w.className = 'w';
      w.append(...poolNodes(part, from, ranges));
      el.appendChild(w);
    }
    // Only the newest line counts as an encounter: a redraw after a seek shows older lines again.
    if (ranges.length && i === lines.length - 1) reportPoolSeen(source[1], l.text, ranges);
    box.appendChild(el);
  });
  // words above the learner's level (off unless features.levelUnderline): one cached request per line
  if (features?.levelUnderline === true) {
    [...box.children].slice(-3).forEach((el) => learning.markSubline(el, el.dataset.text));
  }
  fillTranslations(box);
  if (paneFollow) box.scrollTop = box.scrollHeight;
}

// ---- pool highlight: own pool terms met again get a thin dotted underline ----
const { compile: compilePool, pieces: poolPieces } = globalThis.ST_PoolMatch;
let poolMatcher = null;
let poolVersion = null;
const poolReported = new Set(); // videoId + line already reported as seen

function poolNodes(part, from, ranges) {
  if (!ranges.length) return [part];
  return poolPieces(part, from, ranges).map(({ text, pool }) => {
    if (!pool) return text;
    const span = document.createElement('span');
    span.className = 'pool';
    span.textContent = text;
    return span;
  });
}

function reportPoolSeen(videoId, line, ranges) {
  const key = videoId + '\n' + line;
  if (poolReported.has(key)) return;
  poolReported.add(key);
  if (poolReported.size > 2000) poolReported.delete(poolReported.values().next().value);
  chrome.runtime.sendMessage({ type: 'cs:pool-seen', terms: [...new Set(ranges.map((range) => range.term))], line }).catch(() => {});
}

// The active list comes from the background's cache (refreshed every 5 min and after a review).
async function refreshPoolTerms(force = false) {
  if (force) await chrome.runtime.sendMessage({ type: 'bg:pool-refresh' }).catch(() => null);
  const reply = await chrome.runtime.sendMessage({ type: 'cs:pool-terms', version: poolVersion }).catch(() => null);
  if (!reply || reply.version === poolVersion || !Array.isArray(reply.terms)) return;
  poolVersion = reply.version;
  poolMatcher = reply.enabled === true && reply.terms.length ? compilePool(reply.terms) : null;
  lastSubText = null; // redraw the pane
}

// ---- bilingual pane: each line with its translation into the other language of the pair ----
let paneTransPreference;
try {
  const saved = localStorage.getItem('paneTrans');
  if (saved === '1' || saved === '0') paneTransPreference = saved === '1';
} catch {}
let paneTrans = paneTransPreference ?? false;
const transCache = new Map(); // `${to}|${text}` -> translation
const transRetry = new Map(); // same key -> retry time and best available answer
const lineTranslations = new Map(); // cue -> pending or visible translation
let lastTranslationResetAt;
let transBusy = false;
let rejectedTranslationBatch = null;

function clearPanelTranslations(resetAt) {
  if (lastTranslationResetAt === resetAt) return;
  lastTranslationResetAt = resetAt;
  transCache.clear();
  transRetry.clear();
  lineTranslations.clear();
  rejectedTranslationBatch = null;
  $('subline').querySelectorAll('.tr').forEach((el) => el.remove());
}

function transTo(text) {
  return (detectLang(text) || videoLang()) === nativeLang() ? targetLang() : nativeLang();
}

function fillTranslations(box) {
  let added = false;
  for (const el of box.querySelectorAll('.ln[data-text]')) {
    const key = transTo(el.dataset.text) + '|' + el.dataset.text;
    const paneText = paneTrans && (transCache.get(key) || transRetry.get(key)?.text);
    const tx = paneText || lineTranslations.get(el.dataset.cue)?.text;
    if (!tx) continue;
    let d = el.querySelector('.tr');
    if (!d) {
      d = document.createElement('div');
      el.appendChild(d);
      added = true;
    }
    d.className = paneText ? 'tr' : 'tr temporary';
    if (d.textContent !== tx) d.textContent = tx;
  }
  if (added && paneFollow) box.scrollTop = box.scrollHeight;
}

async function translatePaneLine(el) {
  const { cue, text } = el.dataset;
  if (!text || lineTranslations.has(cue)) return;
  const to = transTo(text);
  const server = S.server;
  const pending = {};
  lineTranslations.set(cue, pending);
  const box = $('subline');
  try {
    const r = await api('/translate/lines', { lines: [text], from: to === 'ru' ? 'en' : 'ru', to }, { timeoutMs: 30000 });
    if (lineTranslations.get(cue) !== pending || server !== S.server || !r.lines?.[0]) return;
    pending.text = r.lines[0];
    fillTranslations(box);
    setTimeout(() => {
      if (lineTranslations.get(cue) !== pending) return;
      lineTranslations.delete(cue);
      for (const line of box.children) {
        if (line.dataset.cue === cue) line.querySelector('.tr.temporary')?.remove();
      }
      fillTranslations(box);
    }, 5000);
  } catch (e) {
    if (lineTranslations.get(cue) === pending && !localStatusKey(e) &&
        server === S.server && [...box.children].some((line) => line.dataset.cue === cue)) {
      addMsg('system', t('error') + e.message);
    }
  } finally {
    if (!pending.text && lineTranslations.get(cue) === pending) lineTranslations.delete(cue);
  }
}

// The current line and the next few first (so the translation is ready when a line starts), then the older ones.
async function requestTranslations(tr, shown, last) {
  if (!paneTrans || transBusy || !tr || !shown.length) return;
  const want = [shown[shown.length - 1], ...tr.lines.slice(last + 1, last + 9), ...shown.slice(0, -1).reverse()];
  const t0 = Date.now();
  if (localRetryAfter > t0) return;
  const miss = [];
  let to = null;
  for (const { text } of want) {
    if (!/\p{L}/u.test(text)) continue; // "♪", "[...]"
    const dir = transTo(text);
    const k = dir + '|' + text;
    if (transCache.has(k) || transRetry.get(k)?.retryAt > t0 || miss.includes(text)) continue;
    if (to && dir !== to) continue; // one direction per request
    to = dir;
    miss.push(text);
    if (miss.length >= 12) break;
  }
  if (!miss.length) return;
  // Panel batches are sorted in video order but can have gaps, so they get no extra context.
  const order = new Map(tr.lines.map((l, i) => [l.text, i]));
  miss.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const batch = JSON.stringify([cur()?.videoId, to, miss]);
  if (rejectedTranslationBatch === batch) return;
  rejectedTranslationBatch = null;
  const server = S.server;
  const resetAt = lastTranslationResetAt;
  const failed = (key, answer, answered) => {
    const previous = transRetry.get(key);
    transRetry.set(key, {
      text: answer || previous?.text,
      answered: answered || previous?.answered,
      retryAt: previous?.answered ? Infinity : Date.now() + TRANSLATION_BACKOFF_MS,
    });
  };
  transBusy = true;
  try {
    const r = await api('/translate/lines', { lines: miss, from: to === 'ru' ? 'en' : 'ru', to }, { timeoutMs: 30000 });
    if (resetAt !== lastTranslationResetAt || server !== S.server) return;
    const unsure = new Set(r.unsure);
    miss.forEach((text, i) => {
      const key = to + '|' + text;
      if (r.lines[i] && !unsure.has(i)) {
        transCache.set(key, r.lines[i]);
        transRetry.delete(key);
      } else {
        failed(key, r.lines[i], true);
      }
    });
    while (transCache.size > 3000) transCache.delete(transCache.keys().next().value);
    fillTranslations($('subline'));
  } catch (e) {
    if (resetAt !== lastTranslationResetAt || server !== S.server) return;
    // Let explicit actions retry immediately. The pane waits for a new batch.
    const rejected = e.body?.error === 'local_failed';
    if (rejected) rejectedTranslationBatch = batch;
    for (const text of miss) {
      const key = to + '|' + text;
      if (!rejected || transRetry.get(key)?.answered) failed(key);
    }
  } finally {
    transBusy = false;
  }
}

function renderTransBtn() {
  const b = $('subTrans');
  b.textContent = '⇄ ' + nativeLang().toUpperCase();
  b.classList.toggle('on', paneTrans);
}

// The whole line (a sentence or a subtitle cue) is highlighted, and only while the playback time is
// really inside it: between lines, or when the text for this moment has not come yet, nothing is
// highlighted rather than the wrong line.
const HL_EARLY = 0.1; // s before a line's start
const HL_LATE = 0.25; // s after its end
function lineEnd(l, next) {
  if (isFinite(l.end) && l.end > l.start) return l.end;
  return next ? next.start : l.start + 4; // a source without end times
}
function highlightPane(box, lines, time) {
  let cur = -1;
  if (time != null) {
    // the latest line that has started and not yet ended (cues may overlap)
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      if (lines[i].start - HL_EARLY <= time && time <= lineEnd(lines[i], lines[i + 1]) + HL_LATE) {
        cur = i;
        break;
      }
    }
  }
  [...box.children].forEach((el, i) => el.classList.toggle('cur', i === cur && !el.classList.contains('empty')));
}

function initPane() {
  const box = $('subline');
  const pane = $('subpane');
  box.addEventListener('click', (e) => {
    const line = e.target.closest('.ln[data-text]');
    if (e.altKey && line) return translatePaneLine(line);
    const w = e.target.closest('.w');
    if (w && line) lookup(w.textContent.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ''), line);
  });
  box.addEventListener('scroll', () => {
    paneFollow = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    $('subJump').classList.toggle('hidden', paneFollow);
  });
  $('subJump').onclick = () => {
    paneFollow = true;
    box.scrollTop = box.scrollHeight;
    $('subJump').classList.add('hidden');
  };
  $('subTrans').onclick = () => {
    paneTrans = !paneTrans;
    rejectedTranslationBatch = null;
    paneTransPreference = paneTrans;
    try {
      localStorage.setItem('paneTrans', paneTrans ? '1' : '0');
    } catch {}
    renderTransBtn();
    lastSubText = null; // redraw with or without the translations
  };
  renderTransBtn();
  // Splitter: drag to set the pane height (remembered), double click to go back to automatic.
  const setHeight = (h) => {
    const max = document.body.clientHeight - 260;
    pane.style.height = Math.round(Math.max(64, Math.min(max, h))) + 'px';
    pane.classList.add('sized');
  };
  try {
    const h = Number(localStorage.getItem('paneHeight'));
    if (h) setHeight(h);
  } catch {}
  const sp = $('splitter');
  sp.addEventListener('pointerdown', (e) => {
    const y0 = e.clientY;
    const h0 = pane.getBoundingClientRect().height;
    sp.setPointerCapture(e.pointerId);
    const move = (ev) => setHeight(h0 + ev.clientY - y0);
    const up = () => {
      sp.removeEventListener('pointermove', move);
      sp.removeEventListener('pointerup', up);
      try {
        localStorage.setItem('paneHeight', String(pane.getBoundingClientRect().height));
      } catch {}
    };
    sp.addEventListener('pointermove', move);
    sp.addEventListener('pointerup', up);
  });
  sp.addEventListener('dblclick', () => {
    pane.style.height = '';
    pane.classList.remove('sized');
    try {
      localStorage.removeItem('paneHeight');
    } catch {}
  });
}

// The pane gets most of the free space until the conversation starts.
function updateChatBusy() {
  document.body.classList.toggle('chat-busy', (conv.on ? conv.turns : chat).some((m) => m.role !== 'system'));
}

async function lookup(word, line) {
  if (!word) return;
  const d = $('dict');
  d.classList.remove('hidden');
  d.innerHTML = `<div class="head"><span>${escapeHtml(word)}</span></div><div>…</div>`;
  try {
    const ts = cur();
    const [, videoId, src, index, time] = JSON.parse(line.dataset.cue);
    const transcript = trStore(videoId)[src];
    const frame = ts?.frames.get(ts.mainFrame);
    const r = await api('/dictionary', {
      word, context: line.dataset.text, nativeLang: nativeLang(), targetLang: targetLang(),
      videoId, title: ts?.title, url: ts?.url, channelId: frame?.channelId, channel: frame?.channel,
      t: time, lang: transcript?.lines[index]?.lang || transcript?.lang,
      prev: transcript?.lines[index - 1]?.text, next: transcript?.lines[index + 1]?.text,
      source: src === 'file' ? 'asr' : src,
    });
    const lang = detectLang(r.word || word) || targetLang();
    d.innerHTML =
      `<div class="head"><span>${escapeHtml(r.word || word)}<span class="ipa">${escapeHtml(r.ipa || '')} · ${escapeHtml(r.pos || '')}</span></span>` +
      `<span><button id="dSay" class="icon">🔊</button><button id="dClose" class="icon">✕</button></span></div>` +
      `<div>${escapeHtml(r.meaning || '')}</div>` +
      (r.example ? `<div class="ex">${escapeHtml(r.example)}</div><div>${escapeHtml(r.example_translation || '')}</div>` : '') +
      `<div class="meta" style="font-size:10.5px;color:var(--muted);margin-top:4px">${r.provider === 'gemma' ? 'Gemma' : 'Claude'}</div>`;
    $('dSay').onclick = () => speak([{ lang, text: r.word || word }]);
    $('dClose').onclick = () => d.classList.add('hidden');
    setProvider(r.provider);
    // The server saved the word to the pool: underline it from now on.
    void refreshPoolTerms(true);
  } catch (e) {
    if (localStatusKey(e)) {
      d.classList.add('hidden');
      return;
    }
    d.innerHTML = `<div class="head"><span>${escapeHtml(word)}</span><button id="dClose" class="icon">✕</button></div><div>${escapeHtml(e.message)}</div>`;
    $('dClose').onclick = () => d.classList.add('hidden');
  }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---- server status (every 5 s) ----
let dismissedMismatch = null;
let dismissedTuneWarn = false;
let serverOk = null;
function applyFeatures(next) {
  features = next;
  const enabled = paneTransPreference ?? !!features?.dualSubtitles;
  if (paneTrans !== enabled) {
    paneTrans = enabled;
    renderTransBtn();
    lastSubText = null;
  }
  renderSettings();
}

async function pollStatus() {
  const server = S.server;
  let st;
  try {
    st = await api('/status', undefined, { timeoutMs: 4000 });
  } catch {
    if (server !== S.server) return;
    serverOk = false;
    $('srvDot').className = 'dot bad';
    $('btnUnloadModel').disabled = true;
    banner('server', t('server_offline'), 'err');
    return;
  }
  if (server !== S.server) return;
  const enabled = st.claudeEnabled === true;
  if (enabled !== claudeEnabled) {
    claudeEnabled = enabled;
    renderSettings();
  }
  if (!serverOk || !features) {
    try {
      const { features: next, marks, pool } = await api('/settings', undefined, { timeoutMs: 4000 });
      if (server !== S.server) return;
      if (Number.isFinite(pool?.retireAfter)) poolRetireAfter = pool.retireAfter;
      tabCaptureLagSec = Number.isFinite(marks?.tabCaptureLagSec) ? Math.max(0, marks.tabCaptureLagSec) : 0;
      applyFeatures(next || {});
      learning.refresh();
    } catch {}
  }
  if (server !== S.server) return;
  if (serverOk === false || serverOk === null) pushServerSettings();
  serverOk = true;
  $('srvDot').className = 'dot ok';
  $('srvDot').title = `server ${st.version} · whisper ${st.whisper.model || '…'} (${st.whisper.device || ''})`;
  clearBanner('server');

  const r = st.resources || {};
  if (r.vram) {
    $('vramText').textContent = `${r.vram.usedGb}/${r.vram.totalGb}`;
    const p = (r.vram.usedGb / r.vram.totalGb) * 100;
    $('vramBar').style.width = p + '%';
    $('vramBar').classList.toggle('hot', r.vram.freeGb < 1.5);
  }
  if (r.ram) {
    const used = Math.round((r.ram.totalGb - r.ram.freeGb) * 10) / 10;
    $('ramText').textContent = `${used}/${r.ram.totalGb}`;
    $('ramBar').style.width = (used / r.ram.totalGb) * 100 + '%';
    $('ramBar').classList.toggle('hot', r.ram.freeGb < 7);
  }
  const lm = st.lmstudio || {};
  $('btnUnloadModel').disabled = !lm.loaded;
  const gemmaChip = $('gemmaChip');
  gemmaChip.className = 'chip mini ' + (st.profile === 'economy' ? 'off' : lm.blocked ? 'warn' : lm.loaded ? 'on' : lm.reachable ? '' : 'off');
  gemmaChip.title = lm.blocked ? lm.blocked : lm.loaded ? `${lm.model}${lm.tokPerSec ? ' · ' + lm.tokPerSec + ' tok/s' : ''}` : lm.error || 'not loaded';
  const cl = st.claude || {};
  $('claudeChip').className = 'chip mini ' + (cl.usable ? 'on' : 'off');
  $('claudeChip').title = cl.usable ? cl.version || '' : cl.lastError || '';

  if (r.degraded) banner('degraded', t('degraded') + (r.reason ? ` (${r.reason})` : ''), 'warn');
  else clearBanner('degraded');
  if (st.autotune && st.autotune.running) banner('autotune', t('autotune_running') + ' ' + (st.autotune.log.slice(-1)[0] || ''), 'info');
  else clearBanner('autotune');
  if (st.whisper.status === 'starting') banner('whisper', t('whisper_loading'), 'info');
  else if (st.whisper.status === 'error') banner('whisper', t('whisper_error') + st.whisper.error, 'err');
  else clearBanner('whisper');
  if (claudeEnabled && !cl.usable && cl.lastError) banner('claude', t('claude_unavailable') + ' — ' + cl.lastError, 'warn');
  else clearBanner('claude');
  if (lm.blocked === 'low_memory') banner('lm', t('local_low_memory', { gb: r.ram?.freeGb ?? '?' }));
  else if (r.economyUnloadReason === 'loaded_externally') banner('lm', t('economy_unload_external'));
  else if (lm.blocked || (lm.reachable && !lm.textModel)) banner('lm', t('local_down'));
  else if (localRetryAfter > Date.now()) banner('lm', t(localNotice, localNoticeVars));
  else clearBanner('lm');

  const mm = companion() && lm.mismatch;
  const mmKey = mm && JSON.stringify(mm);
  if (mm && mmKey !== dismissedMismatch) {
    const fmt = (p) => `ctx ${p.context ?? '?'}, GPU ${p.gpu != null ? Math.round(p.gpu * 100) + '%' : '?'}`;
    banner('mismatch', t('mismatch', { cur: fmt(mm.current), want: fmt(mm.wanted) }), 'warn', [
      { label: t('yes'), fn: () => { clearBanner('mismatch'); dismissedMismatch = mmKey; api('/lmstudio/apply', {}).catch((e) => addMsg('system', t('error') + e.message)); } },
      { label: t('no'), fn: () => { dismissedMismatch = mmKey; clearBanner('mismatch'); } },
    ]);
  } else if (!mm) clearBanner('mismatch');

  renderTuned(st);
  const warns = (st.autotune && st.autotune.tuned && st.autotune.tuned.warnings) || [];
  if (warns.length && !dismissedTuneWarn) banner('tunewarn', warns.join(' '), 'warn', [{ label: '✕', fn: () => { dismissedTuneWarn = true; clearBanner('tunewarn'); } }]);
  else clearBanner('tunewarn');
  if (st.profile !== S.profile) {
    S.profile = st.profile;
    saveSettings();
    renderProfile();
  }
}

function renderTuned(st) {
  const tu = st.autotune && st.autotune.tuned;
  if (!tu) {
    $('tunedInfo').textContent = '—';
    return;
  }
  const g = tu.gemma || {};
  const w = tu.whisper || {};
  const a = tu.after || {};
  const gemma = g.reason === 'shared_model' ? t('s_shared_model', { context: g.context })
    : g.enabled ? `Gemma: GPU ${Math.round(g.gpu * 100)}% · ctx ${g.context} · ${g.tokPerSec} tok/s`
    : `Gemma: off (${g.reason || g.note || ''})`;
  $('tunedInfo').textContent =
    `${t('s_tuned')}: ${tu.tunedAt || ''}\n` +
    `Whisper: ${w.model} · ${w.device} · ${w.compute_type}\n` +
    gemma + '\n' +
    `${t('vram')} ${a.vramFreeGb ?? '?'} ${t('gb')} · ${t('ram')} ${a.ramFreeGb ?? '?'} ${t('gb')} free`;
}

// ============================================================ settings UI
const TASKS = ['chat', 'translate', 'cleanup', 'segment', 'proactive', 'summarize', 'dictionary'];
const LOCAL_ONLY_TASKS = new Set(['translate', 'cleanup', 'segment', 'dictionary', 'summarize']);
const FALLBACK_VOICES = {
  ru: ['ru-RU-SvetlanaNeural', 'ru-RU-DmitryNeural'],
  en: ['en-US-JennyNeural', 'en-US-GuyNeural', 'en-US-AriaNeural', 'en-GB-RyanNeural', 'en-GB-SoniaNeural', 'en-AU-NatashaNeural'],
};

function fillVoices(list) {
  for (const [lang, sel] of [['ru', $('sVoiceRu')], ['en', $('sVoiceEn')]]) {
    const names = list ? list.filter((v) => v.locale.startsWith(lang + '-')).map((v) => v.name) : FALLBACK_VOICES[lang];
    if (!names.includes(S.voices[lang])) names.unshift(S.voices[lang]);
    sel.innerHTML = names.map((n) => `<option value="${n}">${n}</option>`).join('');
    sel.value = S.voices[lang];
  }
}

function renderProfile() {
  document.querySelectorAll('#sProfile button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.profile));
}

function renderSettings() {
  $('sPair').value = S.pair;
  $('sUi').value = S.uiLang;
  $('sRate').value = S.rate;
  $('sRateVal').textContent = (S.rate > 0 ? '+' : '') + S.rate + '%';
  $('sQuestions').value = S.questionEveryMin;
  $('sAskPause').checked = S.askOnPause;
  $('sAskLong').checked = S.askOnLongLine;
  $('sMicMode').value = S.micMode;
  $('sUserSpeech').value = S.userSpeech;
  $('sAutoResume').checked = S.autoResume;
  $('sAutoAsr').checked = S.autoAsr;
  $('sAllLocal').checked = S.allLocal;
  $('sServer').value = S.server;
  renderProfile();
  $('routingSettings').classList.toggle('hidden', !claudeEnabled);
  const box = $('routing');
  box.innerHTML = '';
  for (const task of claudeEnabled ? TASKS : []) {
    if (task === 'chat' || (task === 'proactive' && !features?.proactive)) continue;
    const label = document.createElement('span');
    label.textContent = t('t_' + task);
    const sel = document.createElement('select');
    sel.innerHTML = `<option value="local">${t('local')}</option><option value="claude">${t('claude')}</option>`;
    sel.value = LOCAL_ONLY_TASKS.has(task) ? 'local' : S.routing[task];
    sel.disabled = LOCAL_ONLY_TASKS.has(task) || S.allLocal || S.profile === 'economy';
    sel.onchange = () => {
      S.routing[task] = sel.value;
      saveSettings();
      pushServerSettings();
    };
    box.append(label, sel);
  }
  renderMode();
}

function renderMode() {
  const hushed = !companion();
  const b = $('btnHush');
  b.classList.toggle('hidden', !features?.companionMode);
  b.textContent = hushed ? '🔕' : '🔔';
  b.classList.toggle('hushed', hushed);
  b.title = hushed ? t('hush_resume') : t('btn_hush');
  $('hushChip').classList.toggle('hidden', !features?.companionMode || !hushed);
  $('btnQuiz').classList.toggle('hidden', !features?.quiz);
  $('proactiveSettings').classList.toggle('hidden', !features?.companionMode || !features?.proactive);
  $('btnMic').classList.toggle('hands', S.micMode === 'handsfree' && handsFree);
}

// ============================================================ «Оригинал» / «Перевод» over the video
// The checkboxes edit the set of the active tab's video language (English without a video).
// The content script of the video's frame reports the language, the source and the state.
let displayView = null;

// Returns false when the active tab changed meanwhile.
async function updateDisplayView() {
  const id = tabId;
  const ts = id != null ? tabState(id) : null;
  const state = ts && !isPlayerUrl(ts.url)
    ? await chrome.tabs.sendMessage(id, { type: 'display:state' }).catch(() => null) : null;
  if (id !== tabId) return false;
  displayView = state?.video ? state : null;
  return true;
}

async function refreshDisplay() {
  if (!(await updateDisplayView())) return;
  const { display } = await chrome.storage.local.get('display');
  renderDisplay(display);
}

function renderDisplay(display) {
  const { displaySet, translationLabelKey } = globalThis.ST_Display;
  const view = displayView;
  const lang = view?.lang || 'en';
  const set = displaySet(display, lang);
  $('sShowOrig').checked = set.orig;
  $('sShowTrans').checked = set.trans;
  $('sShowTransLabel').textContent = t(translationLabelKey(lang));
  const parts = [!view ? t('display_no_video') : view.lang ? t('display_lang_' + view.lang) : t('display_lang_unknown')];
  if (view) {
    const shown = [set.orig && t('display_set_orig'), set.trans && t('display_set_trans')].filter(Boolean).join(' + ');
    const reason = view.reason ? t('display_reason_' + view.reason, { gb: view.gb ?? '?' }) : '';
    parts.push(t('display_state_' + view.state, { set: shown, reason }));
    if (view.source) parts.push(t('display_src_' + view.source));
  }
  $('displayStatus').textContent = parts.join(' · ');
}

function bindSettings() {
  const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
  for (const [id, name] of [['sShowOrig', 'orig'], ['sShowTrans', 'trans']]) {
    on(id, 'change', async (e) => {
      const checked = e.target.checked;
      // The tab may have moved to a video in another language since the last look.
      await updateDisplayView();
      const lang = displayView?.lang || 'en';
      chrome.runtime.sendMessage({ type: 'bg:display', lang, patch: { [name]: checked } }).catch(() => {});
    });
  }
  on('sPair', 'change', (e) => { S.pair = e.target.value; saveSettings(); learning.reset(); renderTransBtn(); lastSubText = null; });
  on('sUi', 'change', (e) => { S.uiLang = e.target.value; setLang(S.uiLang); saveSettings(); applyI18n(); renderConversation(); learning.renderWatchSummary(); renderSettings(); updateSourceUi(); setActivity(activity); lastSubText = null; });
  on('sVoiceRu', 'change', (e) => { S.voices.ru = e.target.value; saveSettings(); pushServerSettings(); });
  on('sVoiceEn', 'change', (e) => { S.voices.en = e.target.value; saveSettings(); pushServerSettings(); });
  on('sRate', 'input', (e) => { S.rate = Number(e.target.value); $('sRateVal').textContent = (S.rate > 0 ? '+' : '') + S.rate + '%'; });
  on('sRate', 'change', () => { saveSettings(); pushServerSettings(); });
  on('sQuestions', 'change', (e) => { S.questionEveryMin = Math.max(1, Number(e.target.value) || 5); saveSettings(); });
  on('sAskPause', 'change', (e) => { S.askOnPause = e.target.checked; saveSettings(); });
  on('sAskLong', 'change', (e) => { S.askOnLongLine = e.target.checked; saveSettings(); });
  on('sMicMode', 'change', (e) => { S.micMode = e.target.value; saveSettings(); setHandsFree(S.micMode === 'handsfree'); });
  on('sUserSpeech', 'change', (e) => { S.userSpeech = e.target.value; saveSettings(); });
  on('sAutoResume', 'change', (e) => { S.autoResume = e.target.checked; saveSettings(); });
  on('sAutoAsr', 'change', (e) => { S.autoAsr = e.target.checked; saveSettings(); });
  on('sAllLocal', 'change', (e) => {
    if (!claudeEnabled) return;
    S.allLocal = e.target.checked;
    saveSettings();
    pushServerSettings();
    renderSettings();
  });
  on('sServer', 'change', (e) => {
    const server = e.target.value.replace(/\/+$/, '') || DEFAULTS.server;
    if (server === S.server) return;
    S.server = server;
    claudeEnabled = false;
    localRetryAfter = 0;
    rejectedTranslationBatch = null;
    clearBanner('lm');
    saveSettings();
    serverOk = null;
    applyFeatures(null);
    learning.reset();
    pollStatus();
  });
  document.querySelectorAll('#sProfile button').forEach((b) =>
    b.addEventListener('click', () => {
      S.profile = b.dataset.v;
      saveSettings();
      renderSettings();
      pushServerSettings({ profile: S.profile });
      banner('autotune', t('autotune_running'), 'info');
    })
  );
  on('btnUnloadModel', 'click', async () => {
    $('btnUnloadModel').disabled = true;
    try {
      await api('/lmstudio/unload', {});
    } catch (e) {
      addMsg('system', t('error') + e.message);
    }
    await pollStatus();
  });
  on('btnRecalc', 'click', () => {
    api('/autotune', { force: true, profile: S.profile }).then(() => banner('autotune', t('autotune_running'), 'info')).catch((e) => addMsg('system', t('error') + e.message));
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.translationsResetAt) clearPanelTranslations(changes.translationsResetAt.newValue);
    if (area === 'local' && changes.display) renderDisplay(changes.display.newValue);
  });
  on('btnResetTranslations', 'click', async (event) => {
    const button = event.currentTarget;
    const status = $('resetTranslationsStatus');
    button.disabled = true;
    status.textContent = '';
    try {
      const { lines, sentences } = await api('/translate/reset', {}, { timeoutMs: 5000 });
      const translationsResetAt = Date.now();
      await chrome.storage.local.set({ translationsResetAt });
      clearPanelTranslations(translationsResetAt);
      status.textContent = t('reset_translations_done', { count: lines + sentences });
    } catch (e) {
      status.textContent = t('error') + e.message;
    } finally {
      button.disabled = false;
    }
  });
  on('btnSettings', 'click', () => {
    $('settings').classList.remove('hidden');
    void refreshDisplay();
  });
  // The state over the video changes on its own (lines arrive, translation pauses): follow it while open.
  setInterval(() => {
    if (!$('settings').classList.contains('hidden')) void refreshDisplay();
  }, 1000);
  on('btnCloseSettings', 'click', () => $('settings').classList.add('hidden'));
}

async function setHandsFree(onOff) {
  handsFree = onOff;
  if (onOff) {
    if (!(await ensureMic())) handsFree = false;
  } else releaseMicLater();
  renderMode();
}

// ============================================================ local files: recent list, vocabulary quiz
async function toggleRecent(show) {
  const box = $('recent');
  const open = show ?? box.classList.contains('hidden');
  box.classList.toggle('hidden', !open);
  if (!open) return;
  const { recentFiles = [] } = await chrome.storage.local.get('recentFiles');
  const pos = recentFiles.length ? await chrome.storage.local.get(recentFiles.map((f) => 'pos:' + f.hash)) : {};
  const fmt = (s) => {
    s = Math.floor(s || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
  };
  box.innerHTML = `<div class="head"><b>${t('recent_files')}</b><button class="icon" id="recentClose">✕</button></div>`;
  if (!recentFiles.length) box.insertAdjacentHTML('beforeend', `<div class="empty">${t('recent_none')}</div>`);
  for (const f of recentFiles.slice(0, 12)) {
    const p = pos['pos:' + f.hash];
    const el = document.createElement('button');
    el.className = 'rf';
    el.innerHTML = '<span class="n"></span><span class="m"></span>';
    el.querySelector('.n').textContent = f.name;
    el.querySelector('.m').textContent = [f.duration ? fmt(f.duration) : '', p && p.t ? '▶ ' + fmt(p.t) : ''].filter(Boolean).join(' · ');
    el.title = f.path || '';
    el.onclick = () => {
      openPlayer(f.hash);
      toggleRecent(false);
    };
    box.appendChild(el);
  }
  $('recentClose').onclick = () => toggleRecent(false);
}

// "What did I remember?": words from the vocabulary (all videos and local files) → a quiz in the chat.
async function quiz() {
  if (!features?.quiz) return;
  try {
    const { items } = await api('/vocab?limit=40', undefined, { timeoutMs: 8000 });
    if (!items.length) return addMsg('system', t('quiz_empty'));
    const pick = items.sort(() => Math.random() - 0.5).slice(0, 8);
    const list = pick.map((x) => `- ${x.word}${x.meaning ? ' — ' + x.meaning : ''}${x.title ? ` (${x.title.slice(0, 60)})` : ''}`).join('\n');
    sendChat(t('quiz_prompt', { list }));
  } catch (e) {
    addMsg('system', t('error') + e.message);
  }
}

// ============================================================ wiring
function bindUi() {
  $('btnPlay').onclick = () => { lastInteraction = Date.now(); cmd('toggle'); };
  $('btnBack').onclick = () => cmd('seekRel', -5);
  $('btnFwd').onclick = () => cmd('seekRel', 5);
  $('btnReplay').onclick = () => replayLine();
  $('btnExplain').onclick = () => {
    const line = currentLineText();
    if (!line) return addMsg('system', t('no_line'));
    if (companion()) cmd('pause');
    sendChat(explainPrompt(line));
  };
  $('btnTranslate').onclick = () => translateLine();
  $('btnConv').onclick = () => (conv.on ? endConversation() : startConversation());
  $('convEnd').onclick = endConversation;
  $('convScene').onchange = () => {
    conv.scene = $('convScene').checked ? { latest: true } : null;
    renderConversation();
  };
  $('convSpeak').onchange = () => {
    S.convSpeak = $('convSpeak').checked;
    saveSettings();
    if (!S.convSpeak) player.stop();
  };
  $('btnHush').onclick = toggleHush;
  $('hushChip').onclick = toggleHush;
  $('btnAsr').onclick = () => (asrRunning ? stopAsr() : startAsr(true));
  $('btnOpenFile').onclick = () => openPlayer();
  $('btnRecent').onclick = () => toggleRecent();
  $('btnQuiz').onclick = () => quiz();
  $('btnReset').onclick = async () => {
    const ts = cur();
    if (!ts || !ts.videoId) return;
    await api('/reset', { videoId: ts.videoId }).catch(() => {});
    chat = [];
    saveChat();
    renderChat();
    addMsg('system', t('reset_done'));
  };
  const send = () => {
    const v = $('text').value.trim();
    if (!v) return;
    $('text').value = '';
    autosize();
    player.stop();
    pendingVoice = null;
    renderVoiceHint();
    if (conv.on) sendConversation(v);
    else sendChat(v);
  };
  $('btnSend').onclick = send;
  const autosize = () => {
    const ta = $('text');
    ta.style.height = 'auto';
    ta.style.height = Math.min(110, ta.scrollHeight) + 'px';
  };
  $('text').addEventListener('input', autosize);
  $('text').addEventListener('input', () => {
    if ($('text').value.trim() || pendingVoice == null) return;
    pendingVoice = null; // edited away: nothing recognized waits any more
    renderVoiceHint();
  });
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      send();
    }
  });

  // Mic button: PTT mode -> hold to talk (or click to start/stop); hands-free -> toggle listening.
  let downAt = 0;
  const mic = $('btnMic');
  mic.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (S.micMode === 'handsfree') return setHandsFree(!handsFree);
    if (rec && rec.mode === 'ptt') return stopRecording();
    downAt = Date.now();
    startRecording('ptt');
  });
  const up = () => {
    if (S.micMode === 'handsfree' || !downAt) return;
    const held = Date.now() - downAt;
    downAt = 0;
    if (held > 350) stopRecording(); // short click keeps recording until the next click
  };
  mic.addEventListener('pointerup', up);
  mic.addEventListener('pointerleave', up);

  // Hotkeys while the panel itself has focus.
  let pttDown = false;
  document.addEventListener('keydown', (e) => {
    if (!e.altKey) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!pttDown && !e.repeat) {
        pttDown = true;
        onHotkey('ptt', 'down');
      }
    } else if (e.code === 'KeyS') { e.preventDefault(); onHotkey('pause-listen', 'down'); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); onHotkey('seek-back', 'down'); }
    else if (e.code === 'ArrowRight' && !e.shiftKey && !e.ctrlKey && !e.metaKey &&
        !e.composedPath().some((el) => el instanceof HTMLElement &&
          (el.isContentEditable || el.matches('input, textarea, select, [role="textbox"]')))) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onHotkey('mark', 'down');
    }
    else if (e.code === 'KeyR') { e.preventDefault(); onHotkey('replay-line', 'down'); }
  });
  document.addEventListener('keyup', (e) => {
    if (pttDown && (e.code === 'Space' || e.key === 'Alt')) {
      pttDown = false;
      onHotkey('ptt', 'up');
    }
  });
  document.addEventListener('click', (e) => {
    const d = $('dict');
    // A word may hold an underlined pool part: the click target is then the inner span.
    if (!d.classList.contains('hidden') && !d.contains(e.target) && !e.target.closest('.w')) d.classList.add('hidden');
  });
}

async function setActiveTab(id) {
  tabId = id;
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab) return;
  const ts = tabState(id);
  ts.url = tab.url || '';
  ts.title = tab.title || '';
  const vid = videoIdFromUrl(ts.url);
  if (vid !== ts.videoId) await onVideoChanged(id, vid);
  else await loadChat(vid);
  hello();
  const response = await chrome.runtime.sendMessage({ type: 'bg:asr-state', tabId: id }).catch(() => null);
  if (id !== tabId) return;
  const state = response?.state;
  if (state && state.videoId === ts.videoId) {
    if (state.panel && !asrStarting && !asrRunning) {
      streamAsr = { videoId: state.videoId, tabId: id, fragments: 0, ahead: 0 };
      markAsrRunning(id, state.videoId);
    }
    onBackgroundAsr(state);
  }
  updateSourceUi();
  lastSubText = null;
  setTimeout(() => ensureInjected(id), 1500);
}

// Heartbeat for panel reports and controls.
function hello() {
  if (tabId == null) return;
  if (isPlayerUrl(tabState(tabId).url)) chrome.runtime.sendMessage({ type: 'panel:hello', tabId }).catch(() => {});
  else chrome.tabs.sendMessage(tabId, { type: 'panel:hello' }).catch(() => {});
}

// Tabs opened before the extension was installed have no content script yet.
async function ensureInjected(id) {
  const ts = tabState(id);
  if (ts.frames.size || id !== tabId || isPlayerUrl(ts.url)) return;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'bg:inject-content', tabId: id });
    if (!response?.ok) return;
    hello();
    requestYoutube(id);
  } catch {}
}

// The YouTube transcript request can be lost (page still loading, SPA navigation, an ad): ask again.
function ytRetryTick() {
  const ts = cur();
  if (!ts || !ts.videoId || !ts.videoId.startsWith('yt:') || ts.ytError) return;
  const st = trStore(ts.videoId);
  if (st.youtube && st.youtube.lines.length) return;
  ts.ytAsks = ts.ytAsks || { n: 0, at: Date.now() };
  if (ts.ytAsks.n >= 3 || Date.now() - ts.ytAsks.at < 6000) return;
  ts.ytAsks.n++;
  ts.ytAsks.at = Date.now();
  requestYoutube(tabId);
}

let lastHadSubs = null;
function autoAsrTick() {
  ytRetryTick();
  renderAsrStatus();
  const ts = cur();
  // page subtitles go stale without any event: refresh the source chip when that happens
  const had = !!(ts && ts.videoId && hasSubtitles(ts.videoId));
  if (had !== lastHadSubs) {
    lastHadSubs = had;
    updateSourceUi();
  }
  const n = now();
  if (!S.autoAsr || !ts || !ts.videoId || !n || n.paused || asrRunning) return;
  // Local files are recognized by the server from the file itself (better than capturing tab audio).
  if (/^(file|fileurl|player):/.test(ts.videoId)) return;
  if (hasSubtitles(ts.videoId) || asrAutoTried.has(ts.videoId)) return;
  // Give subtitles a few seconds to show up first.
  const playingFor = ts.history.filter((h) => !h.paused).length;
  if (playingFor < 6) return;
  if (ts.videoId.startsWith('yt:') && !ts.ytError) return; // YouTube transcript still loading
  asrAutoTried.add(ts.videoId);
  addMsg('system', t('no_subs'));
  startAsr(false);
}

// Level, adaptation and progress (learning-panel.js).
const learning = createLearning({
  api, banner, clearBanner, addMsg, nativeLang, targetLang, cur, now, videoLang, activeTranscript,
  server: () => S.server,
  features: () => features || {},
});

// «Разбор» of the marks (review-panel.js).
const review = createReview({ api, reviewed: () => refreshPoolTerms(true), talk: (scene) => startConversation(scene) });

// «Пул» list in the settings (pool-panel.js).
const poolList = createPoolList({ api, retireAfter: () => poolRetireAfter });

// «Повторы» in the settings (repeat-panel.js), on request only.
const repeatList = createRepeatList({ api });

async function main() {
  await loadSettings();
  applyI18n();
  bindUi();
  initPane();
  bindSettings();
  renderSettings();
  fillVoices(null);
  setActivity('idle');
  function connectPanel() {
    const port = chrome.runtime.connect({ name: 'panel' });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (chrome.runtime.id) setTimeout(connectPanel, 250);
    });
  }
  connectPanel();

  const win = await chrome.windows.getCurrent();
  windowId = win.id;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) await setActiveTab(tab.id);
  chrome.tabs.onActivated.addListener((info) => info.windowId === windowId && setActiveTab(info.tabId));
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    const ts = tabs.get(id);
    if (!ts) return;
    if (change.title) ts.title = change.title;
    if (change.url) {
      ts.url = change.url;
      const vid = videoIdFromUrl(change.url);
      if (vid !== ts.videoId) onVideoChanged(id, vid);
    }
    if (change.status === 'complete' && id === tabId) hello();
  });
  chrome.tabs.onRemoved.addListener((id) => tabs.delete(id));

  setInterval(hello, 5000);
  setInterval(renderSubline, 250);
  setInterval(proactiveTick, 1000);
  setInterval(autoAsrTick, 1000);
  setInterval(cleanupAsr, 30000);
  setInterval(fileTranscriptTick, 5000);
  setInterval(pollStatus, 5000);
  // diagnostics heartbeat of the panel itself (server/diag.js)
  setInterval(() => {
    const mem = performance.memory;
    if (!mem) return;
    fetch(S.server + '/diag/client', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ source: 'sidepanel', heapMb: mem.usedJSHeapSize / 1048576, heapTotalMb: mem.totalJSHeapSize / 1048576, uptimeMin: performance.now() / 60000 }),
    }).catch(() => {});
  }, 60_000);
  pollStatus();
  learning.start();
  review.start();
  poolList.start();
  repeatList.start();
  refreshPoolTerms();
  setInterval(refreshPoolTerms, 60_000);
  api('/voices', undefined, { timeoutMs: 15000 }).then((r) => fillVoices(r.voices)).catch(() => {});
  if (S.micMode === 'handsfree') setHandsFree(true);
}

main();
