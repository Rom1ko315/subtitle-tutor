// Waits until the local server reports Whisper ready and Gemma loaded (or times out).
const deadline = Date.now() + Number(process.argv[2] || 600) * 1000;
(async function loop() {
  try {
    const s = await (await fetch('http://127.0.0.1:8765/status')).json();
    const w = s.whisper?.status, g = s.lmstudio?.loaded, a = s.autotune?.running;
    if (w === 'ready' && g && !a) {
      console.log('ready', JSON.stringify({ whisper: s.whisper.model, gemma: s.lmstudio.loadedModel || s.lmstudio.model, tuned: s.autotune?.tuned?.gemma }));
      return;
    }
    if (Date.now() > deadline) return console.log('timeout', JSON.stringify({ w, g, a, last: s.autotune?.log?.slice(-3) }));
  } catch (e) {
    if (Date.now() > deadline) return console.log('timeout: ' + e.message);
  }
  setTimeout(loop, 3000);
})();
