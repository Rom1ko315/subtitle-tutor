// Service worker: opens the side panel, forwards hotkeys, manages the offscreen document that
// captures tab audio (chrome.tabCapture) for speech recognition when a site has no subtitles.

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

// ---------------- hotkeys ----------------
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (panelPorts.size) {
    chrome.runtime.sendMessage({ type: 'bg:command', command }).catch(() => {});
    return;
  }
  // Panel closed: basic video control still works.
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!t) return;
  const cmd = { 'pause-listen': { cmd: 'toggle' }, 'seek-back': { cmd: 'seekRel', value: -5 }, 'seek-forward': { cmd: 'seekRel', value: 5 }, 'replay-line': { cmd: 'seekRel', value: -5 } }[command];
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
      for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'panel:bye' }).catch(() => {});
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
  if (tabId === captureTabId) stopCapture();
});
