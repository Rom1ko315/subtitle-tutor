// «▶ сцена» of the review: where to open a marked scene. Pure, shared by background.js and tests.
(() => {
  const ids = globalThis.ST_VideoId || (typeof require === 'function' ? require('./video-id.js') : null);
  const LEAD_SECONDS = 3;
  const OPENABLE = new Set(['http:', 'https:', 'file:']);

  const sceneStart = (t) => (Number.isFinite(t) ? Math.max(0, t - LEAD_SECONDS) : null);

  // URL for a new tab: YouTube starts at the scene (&t=), other sites get the url only.
  // playerUrl: this extension's local-file player; its pages reopen the file by hash.
  function sceneUrl(url, t, { playerUrl } = {}) {
    if (playerUrl && typeof url === 'string' && url.startsWith(playerUrl + '?') && playerHash(url)) return url;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!OPENABLE.has(parsed.protocol)) return null;
    const start = sceneStart(t);
    if (start != null && ids.youtubeId(parsed)) parsed.searchParams.set('t', Math.floor(start) + 's');
    return parsed.href;
  }

  // null: not a player page; '' : a player page without a file.
  function playerHash(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'chrome-extension:' && parsed.pathname === '/player.html' ? parsed.searchParams.get('h') || '' : null;
    } catch {
      return null;
    }
  }

  function sameVideo(a, b) {
    const hash = playerHash(a);
    if (hash != null || playerHash(b) != null) {
      try {
        return !!hash && hash === playerHash(b) && new URL(a).host === new URL(b).host;
      } catch {
        return false;
      }
    }
    const first = ids.webVideoId(a);
    return first !== 'unknown' && first === ids.webVideoId(b);
  }

  // A repeat opens its video without the subtitle auto-start (per-channel choice, else by video language), once. notes: {videoKey: expiresAt}.
  // The channel preference itself is never written.
  const SUPPRESS_TTL_MS = 5 * 60_000;
  const liveNotes = (notes, now) => Object.fromEntries(Object.entries(notes && typeof notes === 'object' ? notes : {})
    .filter(([, until]) => Number.isFinite(until) && until > now));

  function suppressOnce(notes, key, now = Date.now()) {
    const next = liveNotes(notes, now);
    if (typeof key === 'string' && key && key !== 'unknown') next[key] = now + SUPPRESS_TTL_MS;
    return next;
  }

  function takeSuppressed(notes, key, now = Date.now()) {
    const live = liveNotes(notes, now);
    if (typeof key !== 'string' || !Object.hasOwn(live, key)) return { suppressed: false, notes };
    delete live[key];
    return { suppressed: true, notes: live };
  }

  const scene = { sceneStart, sceneUrl, sameVideo, suppressOnce, takeSuppressed };
  globalThis.ST_Scene = scene;
  if (typeof module !== 'undefined') module.exports = scene;
})();
