// Service worker: opens the side panel, forwards hotkeys, manages the offscreen document that
// captures tab audio (chrome.tabCapture) for speech recognition when a site has no subtitles.
importScripts('lib/watch.js', 'lib/cues.js', 'lib/asr-queue.js', 'lib/video-id.js');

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
let watchStorage = Promise.resolve();
let watchFlush = null;

async function localServerUrl() {
  const { settings } = await chrome.storage.local.get('settings');
  return (settings?.server || DEFAULT_SERVER).replace(/\/+$/, '');
}

async function postLocalJson(route, body, timeout, server) {
  const response = await fetch((server || await localServerUrl()) + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(json.detail || json.error || `HTTP ${response.status}`), { body: json });
  return json;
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
    const seconds = prorateWatchSeconds(item, {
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
    await postLocalJson('/journal/watch', { items: batch }, 10_000);
    // Appends can run during the request. Remove only the prefix the server accepted.
    await withWatchQueue((items) => chrome.storage.session.set({ [WATCH_QUEUE]: items.slice(batch.length) }));
  }
}

function flushWatchQueue() {
  watchFlush ??= postWatchBatches().catch(() => {}).finally(() => { watchFlush = null; });
  return watchFlush;
}
globalThis.__stFlushWatch = flushWatchQueue;

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === WATCH_ALARM) void flushWatchQueue();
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

// ---------------- hotkeys ----------------
async function requestMark(tab, key) {
  const target = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!target) return;
  if (target.url?.startsWith(PLAYER_URL)) {
    await chrome.runtime.sendMessage({ type: 'player:mark', tabId: target.id, key }).catch(() => {});
    return;
  }
  const message = key ? { type: 'mark:make', key } : { type: 'mark:make' };
  await chrome.tabs.sendMessage(target.id, message).catch(() => {});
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'bg:mark') {
    const key = msg.key === 'm' ? 'm' : 'right';
    requestMark(sender.tab, key).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (sender.tab && (msg.type === 'cs:mark' || msg.type === 'cs:dictionary')) {
    const route = msg.type === 'cs:mark' ? '/marks' : '/dictionary';
    postLocalJson(route, msg.body, route === '/marks' ? 10_000 : 28_000)
      .then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg.type === 'cs:watch') {
    if (sender.tab?.id == null || !msg.item) return;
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
