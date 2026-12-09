// Shared transcript identity and channel preferences for web videos.
(() => {
  function hashStr(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  const isYouTubeHost = (hostname) => /(^|\.)(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(hostname);

  // The language auto-start rule lives only on the main YouTube sites (not Music, Studio, embeds).
  const isLanguageRuleHost = (hostname) => /^(?:www|m)\.youtube\.com$/i.test(hostname);

  function youtubeId(url) {
    if (/(^|\.)youtu\.be$/i.test(url.hostname)) return url.pathname.slice(1, 12);
    if (isYouTubeHost(url.hostname)) {
      return url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})(?:\/|$)/)?.[1];
    }
  }

  function subtitleChannelKey(url, meta) {
    if (!isYouTubeHost(url.hostname)) return url.hostname;
    const id = youtubeId(url);
    const channel = meta?.channelId;
    if (typeof channel !== 'string' || !channel || isYouTubeHost(channel)) return '';
    return !id || meta.videoId === id ? channel : '';
  }

  function webVideoId(url) {
    try {
      const u = new URL(url);
      const id = youtubeId(u);
      if (id) return 'yt:' + id;
      for (const key of [...u.searchParams.keys()]) {
        if (/^utm_|^fbclid$|^gclid$/.test(key)) u.searchParams.delete(key);
      }
      return u.hostname + ':' + hashStr(u.pathname + u.search + u.hash);
    } catch {
      return 'unknown';
    }
  }

  const fileUrlVideoId = (url) => 'fileurl:' + hashStr(new URL(url).href);

  function captureVideoId(value) {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!id || id === 'unknown' || id === 'player:none') return '';
    if (!id.includes('://')) return id;
    try {
      const url = new URL(id);
      if (url.protocol === 'file:') return fileUrlVideoId(url);
      if (url.protocol === 'chrome-extension:' && url.pathname === '/player.html') {
        const hash = url.searchParams.get('h');
        return hash ? 'file:' + hash : '';
      }
      return webVideoId(url.href);
    } catch {
      return '';
    }
  }

  function differentVideoIds(first, second, fileAliases) {
    const canonical = (value) => {
      const id = captureVideoId(value);
      return fileAliases?.get(id) || id;
    };
    const a = canonical(first);
    const b = canonical(second);
    if (!a || !b || a === b) return false;
    // A provisional file URL ID and a fingerprint cannot be compared until the file resolves.
    if ((a.startsWith('fileurl:') && b.startsWith('file:')) ||
        (b.startsWith('fileurl:') && a.startsWith('file:'))) return false;
    return true;
  }

  const videoIds = { hashStr, isYouTubeHost, isLanguageRuleHost, youtubeId, subtitleChannelKey, webVideoId, fileUrlVideoId, differentVideoIds };
  globalThis.ST_VideoId = videoIds;
  if (typeof module !== 'undefined') module.exports = videoIds;
})();
