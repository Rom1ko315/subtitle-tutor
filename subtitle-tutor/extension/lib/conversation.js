// «Разговор» and «Повторы» in the side panel: pure helpers, shared by sidepanel.js and node tests.
// The conversation lives only in the panel's memory: nothing here stores anything.
(() => {
  const MAX_TURNS = 12;
  const REPEAT_LEAD_SECONDS = 30;

  const turn = (role, text) => ({ role, text: String(text ?? '') });

  // The history after one exchange: the last 12 turns, a new array.
  function addExchange(history, message, reply) {
    return [...(history || []), turn('user', message), turn('assistant', reply)].slice(-MAX_TURNS);
  }

  // POST /conversation body. scene: null (free talk) | {latest: true} | {markId}.
  function requestBody(history, message, scene) {
    const body = { message, history: (history || []).slice(-MAX_TURNS) };
    if (scene && Number.isSafeInteger(scene.markId)) body.markId = scene.markId;
    else if (scene?.latest) body.scene = true;
    return body;
  }

  // Recognized speech lands in the input field after the text already there; it is never sent by itself.
  function withVoiceText(current, recognized) {
    const said = String(recognized ?? '').trim();
    const before = String(current ?? '');
    if (!said) return before;
    if (!before.trim()) return said;
    return /\s$/.test(before) ? before + said : before + ' ' + said;
  }

  // Where a repeat opens: about 30 s before the first mark (bg:open-scene adds its own short lead).
  function repeatStart({ videoId, url, firstT } = {}) {
    if (!Number.isFinite(firstT)) return null;
    let target = typeof url === 'string' && url ? url : '';
    const youtube = typeof videoId === 'string' && /^yt:([\w-]{11})$/.exec(videoId);
    if (!target && youtube) target = 'https://www.youtube.com/watch?v=' + youtube[1];
    if (!target) return null;
    return { url: target, t: Math.max(0, firstT - REPEAT_LEAD_SECONDS) };
  }

  const api = { MAX_TURNS, addExchange, requestBody, withVoiceText, repeatStart };
  globalThis.ST_Conversation = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
