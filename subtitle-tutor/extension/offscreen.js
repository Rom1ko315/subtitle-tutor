// Offscreen document: captures tab audio (chrome.tabCapture stream id from the panel / service
// worker), keeps it audible and runs speech recognition on it (tabasr.js). Results go to the panel.
import { createTabAsr } from './tabasr.js';

const asr = createTabAsr({
  onResult: (r) => chrome.runtime.sendMessage({ type: 'off:result', ...r }).catch(() => {}),
  onError: (e) => chrome.runtime.sendMessage({ type: 'off:error', ...e }).catch(() => {}),
  onChunk: (c) => chrome.runtime.sendMessage({ type: 'off:chunk', ...c }).catch(() => {}),
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'off:start') {
    start(msg).then(() => sendResponse({ ok: true }), (e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'off:stop') {
    asr.stop().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'off:config') {
    asr.config(msg);
    sendResponse({ ok: true });
  }
});

async function start({ streamId, tabId, server, videoId }) {
  await asr.stop();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  await asr.start(stream, {
    server, videoId, tabId, playback: true,
    onEnded: () => chrome.runtime.sendMessage({ type: 'off:ended', tabId }).catch(() => {}),
  });
}
