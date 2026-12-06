// Shared transcript identity and channel preferences for web videos.
(() => {
  function hashStr(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  const isYouTubeHost = (hostname) => /(^|\.)(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(hostname);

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

  const videoIds = { hashStr, isYouTubeHost, youtubeId, subtitleChannelKey, webVideoId };
  globalThis.ST_VideoId = videoIds;
  if (typeof module !== 'undefined') module.exports = videoIds;
})();
