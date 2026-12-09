// Service worker: opens the side panel, forwards hotkeys, manages the offscreen document that
// captures tab audio (chrome.tabCapture) for speech recognition when a site has no subtitles.
importScripts('lib/watch.js', 'lib/cues.js', 'lib/asr-queue.js', 'lib/video-id.js', 'lib/script-injection.js', 'lib/scene.js');
importScripts('lib/queue-response.js', 'lib/display.js');

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  // Right click on the extension icon → open a local video file in our player.
  chrome.contextMenus.create({ id: 'open-player', title: 'Открыть видеофайл… / Open video file…', contexts: ['action'] }, () => void chrome.runtime.lastError);
});

const PLAYER_URL = chrome.runtime.getURL('player.html');
function openPlayer(hash) {
  return chrome.tabs.create({ url: PLAYER_URL + (hash ? '?h=' + hash : '') });
}
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'open-player') openPlayer();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

let panelPorts = new Set();
let captureTabId = null;

// ---------------- watch journal ----------------
const WATCH_QUEUE = 'journalWatchQueue';
const WATCH_ALARM = 'journalWatchFlush';
const DEFAULT_SERVER = 'http://127.0.0.1:8765';
const muteKey = (tabId) => 'journalWatchMute:' + tabId;
const { prorateWatchSeconds } = globalThis.ST_Watch;
const { queueResponseAction } = globalThis.ST_QueueResponse;
let watchStorage = Promise.resolve();
let watchFlush = null;

async function localServerUrl() {
  const { settings } = await chrome.storage.local.get('settings');
  return (settings?.server || DEFAULT_SERVER).replace(/\/+$/, '');
}

async function postLocal(route, body, timeout, server, method = 'POST') {
  return fetch((server || await localServerUrl()) + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
}

async function postLocalJson(route, body, timeout, server) {
  const response = await postLocal(route, body, timeout, server);
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(json.detail || json.error || `HTTP ${response.status}`), { body: json, status: response.status });
  }
  return json;
}

async function postQueuedJson(route, body, method) {
  try {
    const response = await postLocal(route, body, 10_000, undefined, method);
    const action = queueResponseAction(response.status);
    if (action === 'ok') await response.arrayBuffer();
    else await response.body?.cancel().catch(() => {});
    if (action === 'drop') console.warn(`[Subtitle Tutor] Dropping queued ${route} request after HTTP ${response.status}`);
    return action;
  } catch {
    return queueResponseAction();
  }
}

importScripts('bg-asr.js');

function serializeWatchStorage(operation) {
  const result = watchStorage.then(operation);
  watchStorage = result.catch(() => {});
  return result;
}

function withWatchQueue(operation) {
  return serializeWatchStorage(async () => {
    const stored = await chrome.storage.session.get(WATCH_QUEUE);
    return operation(stored[WATCH_QUEUE] || []);
  });
}

async function enqueueWatch(item, tab) {
  const key = muteKey(tab.id);
  const count = await serializeWatchStorage(async () => {
    const stored = await chrome.storage.session.get([WATCH_QUEUE, key]);
    const items = stored[WATCH_QUEUE] || [];
    const state = stored[key];
    // Reading does not depend on the tab's audio state.
    const seconds = prorateWatchSeconds(item, item.kind === 'reading' ? undefined : {
      lastMuteChangeAt: state?.lastMuteChangeAt,
      muted: tab.mutedInfo?.muted || state?.muted,
    });
    if (!seconds) return 0;
    const id = typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID();
    if (items.some((queued) => queued.id === id)) return items.length;
    items.push({ ...item, id, seconds });
    await chrome.storage.session.set({ [WATCH_QUEUE]: items });
    return items.length;
  });
  if (count >= 10) void flushWatchQueue();
}

async function postWatchBatches() {
  while (true) {
    const batch = await withWatchQueue((items) => items.slice(0, 100));
    if (!batch.length) return;
    const action = await postQueuedJson('/journal/watch', { items: batch });
    if (action === 'retry') return;
    // Drop or acknowledge only the posted batch, preserving concurrent appends.
    await withWatchQueue((items) => chrome.storage.session.set({ [WATCH_QUEUE]: items.slice(batch.length) }));
  }
}

function flushWatchQueue() {
  watchFlush ??= postWatchBatches().catch(() => {}).finally(() => { watchFlush = null; });
  return watchFlush;
}
globalThis.__stFlushWatch = flushWatchQueue;

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === WATCH_ALARM) {
    void flushWatchQueue();
    void flushMarkQueue();
    void flushPoolSeen();
  }
});
chrome.alarms.get(WATCH_ALARM).then((alarm) => {
  if (!alarm) return chrome.alarms.create(WATCH_ALARM, { periodInMinutes: 1 });
}).catch(() => {});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.mutedInfo) return;
  const muted = changeInfo.mutedInfo.muted;
  const lastMuteChangeAt = Date.now();
  const key = muteKey(tabId);
  serializeWatchStorage(async () => {
    const stored = await chrome.storage.session.get(key);
    if (stored[key]?.muted !== muted) {
      await chrome.storage.session.set({ [key]: { muted, lastMuteChangeAt } });
    }
  }).catch(() => {});
});

// ---------------- marks ----------------
const MARK_QUEUE = 'markQueue';
const MAX_QUEUED_MARKS = 500;
let markStorage = Promise.resolve();
let markFlush = null;

function withMarkQueue(operation) {
  const result = markStorage.then(async () => {
    const stored = await chrome.storage.session.get(MARK_QUEUE);
    return operation(stored[MARK_QUEUE] || []);
  });
  markStorage = result.catch(() => {});
  return result;
}

async function enqueueMark(body) {
  const clientId = crypto.randomUUID();
  await withMarkQueue(async (items) => {
    const next = [...items, { ...body, clientId }];
    await chrome.storage.session.set({ [MARK_QUEUE]: next.slice(-MAX_QUEUED_MARKS) });
    if (next.length > MAX_QUEUED_MARKS) {
      console.warn(`[Subtitle Tutor] Mark queue is full. Dropped ${next.length - MAX_QUEUED_MARKS} oldest mark(s)`);
    }
  });
  void flushMarkQueue();
  return { ok: true, clientId };
}

async function enqueueMarkPatch(clientId, body) {
  const entry = { op: 'patch', queueId: crypto.randomUUID(), clientId, body };
  const ok = await withMarkQueue(async (items) => {
    if (items.length >= MAX_QUEUED_MARKS) return false;
    await chrome.storage.session.set({ [MARK_QUEUE]: [...items, entry] });
    return true;
  });
  if (ok) void flushMarkQueue();
  return { ok };
}

async function markConfig() {
  const response = await fetch((await localServerUrl()) + '/settings', { signal: AbortSignal.timeout(2000) });
  if (!response.ok) return { lateTextViaPlayer: false };
  const config = await response.json();
  return { lateTextViaPlayer: config?.marks?.lateTextViaPlayer === true };
}

async function postQueuedMarks() {
  while (true) {
    const mark = await withMarkQueue((items) => items[0]);
    if (!mark) return;
    const action = mark.op === 'patch'
      ? await postQueuedJson('/marks/client/' + encodeURIComponent(mark.clientId), mark.body, 'PATCH')
      : await postQueuedJson('/marks', mark);
    if (action === 'retry') return;
    if (action === 'ok' && mark.op !== 'patch' && typeof mark.term === 'string' && mark.term.trim()) {
      await invalidatePoolTerms().catch(() => {});
    }
    // The limit may have evicted this entry while its request was in flight.
    const key = mark.queueId ?? mark.clientId;
    await withMarkQueue((items) => chrome.storage.session.set({
      [MARK_QUEUE]: items.filter((item) => (item.queueId ?? item.clientId) !== key),
    }));
  }
}

function flushMarkQueue() {
  markFlush ??= postQueuedMarks().catch(() => {}).finally(() => { markFlush = null; });
  return markFlush;
}

// ---------------- pool highlight ----------------
// Active pool terms for the overlay and the panel: cached, refreshed every 5 min and after a review.
const POOL_TERMS = 'poolTerms';
const POOL_SEEN_QUEUE = 'poolSeenQueue';
const POOL_TTL_MS = 5 * 60_000;
const POOL_RETRY_MS = 30_000;
const MAX_POOL_SEEN = 500;
let poolFetch = null;
let poolSeenStorage = Promise.resolve();
let poolSeenFlush = null;

async function fetchPoolTerms(server, stored) {
  let next;
  try {
    const config = await fetch(server + '/settings', { signal: AbortSignal.timeout(4000) });
    if (!config.ok) throw new Error('settings ' + config.status);
    const enabled = (await config.json())?.features?.poolHighlight !== false;
    let terms = [];
    if (enabled) {
      const response = await fetch(server + '/pool?active=1', { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('pool ' + response.status);
      const rows = await response.json();
      terms = Array.isArray(rows) ? rows.map((row) => row?.term).filter((term) => typeof term === 'string' && term) : [];
    }
    const same = stored?.server === server && stored.enabled === enabled && JSON.stringify(stored.terms) === JSON.stringify(terms);
    next = { server, fetchedAt: Date.now(), enabled, terms, version: same ? stored.version : Date.now() };
  } catch {
    // Server down: keep what we had for this server and try again soon.
    const kept = stored?.server === server ? stored : { server, enabled: false, terms: [], version: 0 };
    next = { ...kept, fetchedAt: Date.now() - POOL_TTL_MS + POOL_RETRY_MS };
  }
  await chrome.storage.session.set({ [POOL_TERMS]: next });
  return next;
}

async function poolTerms(force = false) {
  const server = await localServerUrl();
  const stored = (await chrome.storage.session.get(POOL_TERMS))[POOL_TERMS];
  if (!force && !poolFetch && stored?.server === server && Date.now() - stored.fetchedAt < POOL_TTL_MS) return stored;
  if (force && poolFetch) await poolFetch;
  poolFetch ??= fetchPoolTerms(server, stored).finally(() => { poolFetch = null; });
  return poolFetch;
}

// A new word mark or dictionary lookup added a term: the next ask fetches the list again.
async function invalidatePoolTerms() {
  await poolFetch?.catch(() => {});
  const stored = (await chrome.storage.session.get(POOL_TERMS))[POOL_TERMS];
  if (stored) await chrome.storage.session.set({ [POOL_TERMS]: { ...stored, fetchedAt: 0 } });
}

// Only a changed list travels: the caller passes the version it already has.
async function poolTermsReply(version) {
  const { version: current, enabled, terms } = await poolTerms();
  return current === version ? { version: current, enabled } : { version: current, enabled, terms };
}

function withPoolSeenQueue(operation) {
  const result = poolSeenStorage.then(async () => {
    const stored = await chrome.storage.session.get(POOL_SEEN_QUEUE);
    return operation(stored[POOL_SEEN_QUEUE] || []);
  });
  poolSeenStorage = result.catch(() => {});
  return result;
}

async function enqueuePoolSeen(terms, line) {
  const count = await withPoolSeenQueue(async (items) => {
    if (items.some((item) => item.line === line && JSON.stringify(item.terms) === JSON.stringify(terms))) return items.length;
    const next = [...items, { terms, line }].slice(-MAX_POOL_SEEN);
    await chrome.storage.session.set({ [POOL_SEEN_QUEUE]: next });
    return next.length;
  });
  if (count >= 20) void flushPoolSeen();
}

async function postPoolSeen() {
  while (true) {
    const batch = await withPoolSeenQueue((items) => items.slice(0, 100));
    if (!batch.length) return;
    const action = await postQueuedJson('/pool/seen', { items: batch });
    if (action === 'retry') return;
    await withPoolSeenQueue((items) => chrome.storage.session.set({ [POOL_SEEN_QUEUE]: items.slice(batch.length) }));
  }
}

function flushPoolSeen() {
  poolSeenFlush ??= postPoolSeen().catch(() => {}).finally(() => { poolSeenFlush = null; });
  return poolSeenFlush;
}
globalThis.__stFlushPoolSeen = flushPoolSeen;

const validPoolSeen = (msg) => Array.isArray(msg.terms) && msg.terms.length > 0 && msg.terms.length <= 50 &&
  msg.terms.every((term) => typeof term === 'string' && term.length <= 300) &&
  typeof msg.line === 'string' && msg.line.trim() && msg.line.length <= 1000;

// ---------------- content script recovery ----------------
async function injectContent(tabId) {
  const manifest = chrome.runtime.getManifest();
  const { scriptInjection } = globalThis.ST_ScriptInjection;
  const { isYouTubeHost } = globalThis.ST_VideoId;
  await chrome.scripting.executeScript(scriptInjection(manifest, 'mse_tap.js', tabId));
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const frameIds = (frames || []).filter(({ url }) => {
    try {
      return isYouTubeHost(new URL(url).hostname);
    } catch {
      return false;
    }
  }).map(({ frameId }) => frameId);
  if (frameIds.length) {
    const youtube = scriptInjection(manifest, 'yt_main.js', tabId);
    await chrome.scripting.executeScript({ ...youtube, target: { tabId, frameIds } }).catch(() => {});
  }
  await chrome.scripting.executeScript(scriptInjection(manifest, 'content.js', tabId));
  return { ok: true };
}

// ---------------- video frame routing ----------------
const OWNER_KEYS = new Set(['KeyC', 'KeyT', 'KeyM', 'ArrowRight', 'Mark']);

function relayFrameMessage(msg, sender) {
  const { tab, frameId, documentId } = sender;
  if (sender.id !== chrome.runtime.id || tab?.id == null) return;
  if (msg.type === 'cs:frame-candidate' && frameId > 0 && documentId &&
      Number.isFinite(msg.score) && msg.score >= 0 && Number.isFinite(msg.subtitleScore) && msg.subtitleScore >= 0) {
    return chrome.tabs.sendMessage(tab.id, {
      type: 'frame:candidate', frame: { frameId, documentId }, score: msg.score, subtitleScore: msg.subtitleScore,
      url: sender.url, // Link top-frame reading marks to the embedded video.
    }, { frameId: 0 });
  }
  if (frameId !== 0 || !Number.isInteger(msg.frame?.frameId) || msg.frame.frameId < 1 ||
      typeof msg.frame.documentId !== 'string' || !msg.frame.documentId) return;
  // Both IDs must match, so a navigation cannot redirect a pending key to a new document.
  const target = { frameId: msg.frame.frameId, documentId: msg.frame.documentId };
  if (msg.type === 'cs:frame-owners') {
    return chrome.tabs.sendMessage(tab.id, {
      type: 'frame:owners', watch: msg.watch === true, subtitles: msg.subtitles === true,
    }, target);
  }
  if (msg.type === 'cs:owner-key' && OWNER_KEYS.has(msg.key)) {
    return chrome.tabs.sendMessage(tab.id, { type: 'frame:key', key: msg.key }, target);
  }
}

// ---------------- hotkeys ----------------
async function requestMark(tab, key) {
  const target = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!target) return;
  if (target.url?.startsWith(PLAYER_URL)) {
    await chrome.runtime.sendMessage({ type: 'player:mark', tabId: target.id, key }).catch(() => {});
    return;
  }
  const message = key ? { type: 'mark:make', key } : { type: 'mark:make' };
  await chrome.tabs.sendMessage(target.id, message, { frameId: 0 }).catch(() => {});
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'mark') return requestMark(tab);
  if (command === 'toggle-subs') {
    const target = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (target) chrome.tabs.sendMessage(target.id, { type: 'asr:toggle-subs' }, { frameId: 0 }).catch(() => {});
    return;
  }
  if (panelPorts.size) {
    chrome.runtime.sendMessage({ type: 'bg:command', command }).catch(() => {});
    return;
  }
  // Panel closed: basic video control still works.
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!t) return;
  const cmd = { 'pause-listen': { cmd: 'toggle' }, 'seek-back': { cmd: 'seekRel', value: -5 }, 'replay-line': { cmd: 'seekRel', value: -5 } }[command];
  if (cmd && t.url && t.url.startsWith(PLAYER_URL)) chrome.runtime.sendMessage({ type: 'player:cmd', tabId: t.id, ...cmd }).catch(() => {});
  else if (cmd) chrome.tabs.sendMessage(t.id, { type: 'cmd', ...cmd }).catch(() => {});
  if (command === 'pause-listen') chrome.sidePanel.open({ tabId: t.id }).catch(() => {});
});

// ---------------- review: «▶ сцена» ----------------
// A tab already holding the video seeks there and plays; otherwise the scene opens in a new tab.
async function openScene({ url, t, repeat }) {
  const { sceneStart, sceneUrl, sameVideo } = globalThis.ST_Scene;
  if (typeof url !== 'string' || !url) return { ok: false };
  const start = sceneStart(t);
  // The open tab first (local-file player pages included); the url only for a new tab.
  if (start != null) {
    const tabs = (await chrome.tabs.query({})).filter((tab) => tab.url && sameVideo(tab.url, url));
    tabs.sort((a, b) => Number(b.active) - Number(a.active));
    for (const tab of tabs) {
      const command = (cmd, value) => (tab.url.startsWith(PLAYER_URL)
        ? chrome.runtime.sendMessage({ type: 'player:cmd', tabId: tab.id, cmd, value })
        : chrome.tabs.sendMessage(tab.id, { type: 'cmd', cmd, value }, { frameId: 0 })).catch(() => null);
      const reply = await command('seekTo', start);
      if (!reply?.ok) continue;
      // The scene plays: a paused video starts (no loop, no replay of its own).
      await command('play');
      await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      return { ok: true, seeked: true };
    }
  }
  const target = sceneUrl(url, t, { playerUrl: PLAYER_URL });
  if (!target) return { ok: false };
  // A repeat («Повторы») opens without the subtitle auto-start (per-channel choice, else by video language on YouTube), once.
  if (repeat === true && !target.startsWith(PLAYER_URL)) await suppressAutoStart(globalThis.ST_VideoId.webVideoId(target));
  await chrome.tabs.create({ url: target });
  return { ok: true, opened: true };
}

// One-shot notes {videoKey: expiresAt} in session storage; content scripts take them through a message.
const SUPPRESS_KEY = 'subsSuppressOnce';
let suppressNotes = Promise.resolve();
function withSuppressNotes(change) {
  const next = suppressNotes.then(async () => {
    const { [SUPPRESS_KEY]: notes } = await chrome.storage.session.get(SUPPRESS_KEY);
    const { result, notes: updated } = change(notes);
    if (updated !== notes) await chrome.storage.session.set({ [SUPPRESS_KEY]: updated });
    return result;
  });
  suppressNotes = next.catch(() => {});
  return next;
}
const suppressAutoStart = (key) => withSuppressNotes((notes) => ({ notes: globalThis.ST_Scene.suppressOnce(notes, key) }));
const takeAutoStartNote = (key) => withSuppressNotes((notes) => {
  const { suppressed, notes: updated } = globalThis.ST_Scene.takeSuppressed(notes, key);
  return { result: { suppressed }, notes: updated };
});

// ---------------- side panel lifetime ----------------
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'panel') return;
  panelPorts.add(port);
  port.onDisconnect.addListener(async () => {
    panelPorts.delete(port);
    if (!panelPorts.size) {
      await stopCapture();
      // Restore video volume / stop hotkey interception in all tabs.
      const tabs = await chrome.tabs.query({});
      if (panelPorts.size) return;
      for (const t of tabs) {
        chrome.tabs.sendMessage(t.id, { type: 'panel:bye' }).catch(() => {});
        globalThis.ST_BgAsr.releasePanel(t.id).catch(() => {});
      }
      chrome.runtime.sendMessage({ type: 'panel:bye' }).catch(() => {}); // player pages
    }
  });
});

// ---------------- offscreen tab-audio capture ----------------
async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture tab audio for speech recognition while it keeps playing for the user',
  });
}

async function startCapture({ tabId, streamId, server, videoId }) {
  await stopCapture();
  if (!streamId) {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  }
  await ensureOffscreen();
  captureTabId = tabId;
  const res = await chrome.runtime.sendMessage({ type: 'off:start', target: 'offscreen', streamId, tabId, server, videoId });
  if (!res || !res.ok) {
    captureTabId = null;
    throw new Error((res && res.error) || 'offscreen start failed');
  }
  return { ok: true };
}

async function stopCapture() {
  if (captureTabId == null) return;
  captureTabId = null;
  await chrome.runtime.sendMessage({ type: 'off:stop', target: 'offscreen' }).catch(() => {});
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) await chrome.offscreen.closeDocument().catch(() => {});
}

// ---------------- «Оригинал» / «Перевод» per video language ----------------
// Hotkeys (content scripts) and the panel both change it; writes are serialized here.
let writingDisplay = Promise.resolve();
function rememberDisplay(lang, patch) {
  const { withDisplay } = globalThis.ST_Display;
  const next = writingDisplay.then(async () => {
    const { display } = await chrome.storage.local.get('display');
    await chrome.storage.local.set({ display: withDisplay(display, lang, patch) });
    return { ok: true };
  });
  writingDisplay = next.catch(() => {});
  return next;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if ((msg.type === 'cs:display' && sender.tab) ||
      (msg.type === 'bg:display' && sender.url === chrome.runtime.getURL('sidepanel.html'))) {
    if ((msg.lang !== 'en' && msg.lang !== 'ru') || !msg.patch || typeof msg.patch !== 'object') return;
    rememberDisplay(msg.lang, msg.patch).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'bg:inject-content' && sender.url === chrome.runtime.getURL('sidepanel.html')) {
    injectContent(msg.tabId).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'bg:open-scene' && sender.url === chrome.runtime.getURL('sidepanel.html')) {
    openScene(msg).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'cs:subs-autostart' && sender.tab && typeof msg.key === 'string') {
    takeAutoStartNote(msg.key).then(sendResponse, () => sendResponse({ suppressed: false }));
    return true;
  }
  if (msg.type === 'cs:pool-terms') {
    poolTermsReply(msg.version).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg.type === 'cs:pool-seen' && validPoolSeen(msg)) {
    enqueuePoolSeen(msg.terms, msg.line).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'bg:pool-refresh' && sender.url === chrome.runtime.getURL('sidepanel.html')) {
    poolTerms(true).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'cs:frame-candidate' || msg.type === 'cs:frame-owners' || msg.type === 'cs:owner-key') {
    relayFrameMessage(msg, sender)?.catch(() => {});
    return;
  }
  if (msg.type === 'bg:mark') {
    const key = msg.key === 'm' ? 'm' : 'right';
    requestMark(sender.tab, key).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (sender.tab && msg.type === 'cs:mark' && msg.body) {
    enqueueMark(msg.body).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (sender.tab && msg.type === 'cs:mark-patch' && typeof msg.clientId === 'string' &&
      /^[\w-]{1,128}$/.test(msg.clientId) && msg.body) {
    enqueueMarkPatch(msg.clientId, msg.body).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (sender.tab && msg.type === 'cs:mark-config') {
    markConfig().then(sendResponse, () => sendResponse({ lateTextViaPlayer: false }));
    return true;
  }
  if (sender.tab && msg.type === 'cs:mark-late-text') {
    const { clientId, mark, reason, source } = msg;
    postLocal('/diag/mark-late-text', { clientId, mark, reason, source }, 5_000).catch(() => {});
    return;
  }
  if (sender.tab && msg.type === 'cs:dictionary') {
    // The server saved the word as a pool term: invalidate before answering, so the caller's re-ask sees it.
    postLocalJson('/dictionary', msg.body, 28_000).then(async (reply) => {
      await invalidatePoolTerms().catch(() => {});
      sendResponse(reply);
    }, () => sendResponse(null));
    return true;
  }
  if (sender.tab && msg.type === 'cs:diag' && msg.body) {
    const pending = globalThis.ST_BgAsr?.pending?.(sender.tab.id);
    postLocal('/diag/client', { ...msg.body, tabId: sender.tab.id, asrPending: pending }, 5_000).catch(() => {});
    return;
  }
  if (msg.type === 'cs:watch') {
    if (sender.tab?.id == null || !msg.item) return;
    if (msg.item.kind === 'reading' && sender.frameId !== 0) return;
    enqueueWatch(msg.item, sender.tab).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'bg:capture-start') {
    startCapture(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'bg:capture-stop') {
    stopCapture().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'bg:capture-state') {
    sendResponse({ tabId: captureTabId });
    return;
  }
  if (msg.type === 'bg:open-player') {
    openPlayer(msg.hash).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'off:ended') {
    captureTabId = null;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serializeWatchStorage(() => chrome.storage.session.remove(muteKey(tabId))).catch(() => {});
  if (tabId === captureTabId) stopCapture();
});
