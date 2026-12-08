// YouTube top frame, isolated world, document_start. Earlier versions could leave YouTube's
// "captions on" stored; yt_main.js (MAIN world) removes that trace once. The flag lives in
// chrome.storage, which only this world can read, so ask as early as it is known.
(() => {
  if (window.__subtitleTutorYtFlags) return;
  window.__subtitleTutorYtFlags = true;
  window.addEventListener('message', (e) => {
    if (e.source === window && e.data?.__subtitleTutor === 'yt-cc-cleanup-done') {
      chrome.storage.local.set({ ccCleanupDone: true }).catch(() => {});
    }
  });
  chrome.storage.local.get('ccCleanupDone').then(({ ccCleanupDone }) => {
    if (ccCleanupDone !== true) window.postMessage({ __subtitleTutor: 'yt-cc-cleanup' }, '*');
  }).catch(() => {});
})();
