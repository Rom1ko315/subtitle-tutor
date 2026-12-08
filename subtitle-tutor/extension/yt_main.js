// YouTube, MAIN world: full transcript with timestamps.
// 1) captionTracks from the player response -> fetch baseUrl&fmt=json3;
// 2) if YouTube demands a PO token (empty response), make the player load captions itself and
//    capture its own /api/timedtext response (fetch/XHR hook).
// Results are posted to the isolated content script with window.postMessage.
(() => {
  if (window.__subtitleTutorYT) return;
  window.__subtitleTutorYT = true;

  const { audioLanguage } = globalThis.ST_YtLang;
  let active = false;      // the side panel asked at least once -> follow navigation
  let lastVideo = null;
  let waiting = null;
  let playerRequests = Promise.resolve();
  const origFetch = window.fetch;

  function post(payload) {
    window.postMessage({ __subtitleTutor: 'yt-transcript', ...payload }, '*');
  }

  function parseJson3(text) {
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      return [];
    }
    const out = [];
    for (const ev of j.events || []) {
      if (!ev.segs || ev.aAppend) continue;
      const t = ev.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const start = (ev.tStartMs || 0) / 1000;
      out.push({ start, end: start + (ev.dDurationMs || 2000) / 1000, text: t });
    }
    return out;
  }

  function parseXml(text) {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      const out = [];
      doc.querySelectorAll('text').forEach((n) => {
        const start = parseFloat(n.getAttribute('start') || '0');
        out.push({ start, end: start + parseFloat(n.getAttribute('dur') || '2'), text: decode(n.textContent) });
      });
      doc.querySelectorAll('p').forEach((n) => {
        const start = parseInt(n.getAttribute('t') || '0', 10) / 1000;
        out.push({ start, end: start + parseInt(n.getAttribute('d') || '2000', 10) / 1000, text: decode(n.textContent) });
      });
      return out.filter((l) => l.text);
    } catch {
      return [];
    }
  }

  function decode(s) {
    const ta = document.createElement('textarea');
    ta.innerHTML = s || '';
    return ta.value.replace(/\s+/g, ' ').trim();
  }

  function parseAny(text) {
    const t = (text || '').trim();
    if (!t) return [];
    return t[0] === '{' ? parseJson3(t) : parseXml(t);
  }

  // Player's own caption requests (carry the PO token).
  function onTimedText(url, text) {
    if (!waiting) return;
    let u;
    try {
      u = new URL(url, location.origin);
    } catch {
      return;
    }
    const vid = u.searchParams.get('v');
    if (vid && vid !== waiting.videoId) return;
    // a translated track (tlang) or another dub's captions are not what is being said
    if (u.searchParams.get('tlang')) return;
    const lang = u.searchParams.get('lang');
    if (lang && lang !== waiting.track.languageCode) return;
    if (waiting.track.kind !== 'asr' && u.searchParams.get('kind') === 'asr') return;
    const lines = parseAny(text);
    if (!lines.length) return;
    waiting.finish(lines);
  }

  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (url && url.includes('/api/timedtext')) {
        p.then((res) => res.clone().text().then((t) => onTimedText(url, t))).catch(() => {});
      }
    } catch {}
    return p;
  };
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__stUrl = url;
    return origOpen.apply(this, arguments);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    const url = this.__stUrl && String(this.__stUrl);
    if (url && url.includes('/api/timedtext')) {
      this.addEventListener('load', () => {
        try {
          onTimedText(url, typeof this.response === 'string' ? this.response : this.responseText);
        } catch {}
      });
    }
    return origSend.apply(this, arguments);
  };

  function player() {
    return document.getElementById('movie_player');
  }

  function currentVideoId() {
    return new URLSearchParams(location.search).get('v') || location.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})(?:\/|$)/)?.[1];
  }

  function activePlayerResponse() {
    try {
      return player()?.getPlayerResponse?.();
    } catch {}
  }

  function playerResponse() {
    const urlVid = currentVideoId();
    const pr = activePlayerResponse();
    if (pr?.videoDetails?.videoId && (!urlVid || pr.videoDetails.videoId === urlVid)) return pr;
    const init = window.ytInitialPlayerResponse;
    return init?.videoDetails?.videoId && (!urlVid || init.videoDetails.videoId === urlVid) ? init : null;
  }

  // Language of the audio being played. Videos with AI dubs have auto captions for every dub, and
  // YouTube may show the captions of the interface language by default.
  function audioLang(pr) {
    let activeTrack;
    try {
      activeTrack = player()?.getAudioTrack?.();
    } catch {}
    return audioLanguage(pr, activeTrack);
  }

  let metaTimer;
  function publishMeta(attempt = 0) {
    clearTimeout(metaTimer);
    const urlVid = currentVideoId();
    const activeResponse = activePlayerResponse();
    const pr = activeResponse?.videoDetails?.videoId ? activeResponse : window.ytInitialPlayerResponse;
    const details = pr?.videoDetails;
    const micro = pr?.microformat?.playerMicroformatRenderer;
    const matchesUrl = details?.videoId && (!urlVid || details.videoId === urlVid);
    const channelId = details?.channelId || micro?.externalChannelId || '';
    if (matchesUrl) {
      window.postMessage({
        __subtitleTutor: 'yt-meta',
        videoId: details.videoId,
        audioLang: audioLang(pr),
        channelId,
        channel: details.author || micro?.ownerChannelName || '',
        title: details.title || micro?.title?.simpleText || '',
        category: micro?.category || details.category || '',
      }, '*');
    }
    if (attempt < 20 && (!matchesUrl || !channelId || !micro?.category || !activeResponse?.videoDetails?.videoId)) {
      metaTimer = setTimeout(() => publishMeta(attempt + 1), 500);
    }
  }

  function chooseTrack(tracks, audio) {
    const lang = (t) => (t.languageCode || '').slice(0, 2);
    if (audio) {
      const same = tracks.filter((t) => lang(t) === audio);
      const pick = same.find((t) => t.kind !== 'asr') || same.find((t) => t.kind === 'asr');
      if (pick) return pick;
    }
    const asr = tracks.find((t) => t.kind === 'asr');
    const spoken = asr ? lang(asr) : null; // auto captions reveal the spoken language
    return (
      tracks.find((t) => t.kind !== 'asr' && spoken && lang(t) === spoken) ||
      (!spoken && tracks.find((t) => t.kind !== 'asr' && ['en', 'ru'].includes(lang(t)))) ||
      asr ||
      tracks.find((t) => t.kind !== 'asr' && ['en', 'ru'].includes(lang(t))) ||
      tracks[0]
    );
  }

  function captionTracks(pr) {
    return pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  }

  async function fetchTrack(track) {
    try {
      const { baseUrl } = track;
      const url = /[?&]fmt=/.test(baseUrl) ? baseUrl : baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'fmt=json3';
      const r = await origFetch(url, { credentials: 'include', signal: AbortSignal.timeout(6000) });
      return parseAny(await r.text());
    } catch {
      return [];
    }
  }

  // Serialize player-assisted requests so the panel and overlay cannot switch each other's track.
  function fetchThroughPlayer(videoId, track) {
    const run = playerRequests.then(() => new Promise((resolve) => {
      const p = player();
      if (playerResponse()?.videoDetails?.videoId !== videoId || !p?.setOption) return resolve([]);
      let previous;
      try { previous = p.getOption?.('captions', 'track'); } catch {}
      const timer = setTimeout(() => finish([]), 8000);
      function finish(lines) {
        clearTimeout(timer);
        waiting = null;
        if (playerResponse()?.videoDetails?.videoId === videoId) {
          try {
            if (previous?.languageCode) p.setOption('captions', 'track', previous);
            else p.unloadModule?.('captions');
          } catch {}
        }
        resolve(lines);
      }
      waiting = { videoId, track, finish };
      try {
        p.loadModule?.('captions');
        p.setOption('captions', 'track', { languageCode: track.languageCode, kind: track.kind });
      } catch {
        finish([]);
      }
    }));
    playerRequests = run.catch(() => []);
    return run;
  }

  async function readTrack(videoId, track) {
    const lines = await fetchTrack(track);
    return lines.length ? lines : fetchThroughPlayer(videoId, track);
  }

  let retryTimer = null;
  async function load(force, attempt = 0) {
    clearTimeout(retryTimer);
    const pr = playerResponse();
    const videoId = pr && pr.videoDetails && pr.videoDetails.videoId;
    // the player has not switched to the new video yet (SPA navigation, an ad): try again shortly
    if (!videoId) {
      if (attempt < 15) retryTimer = setTimeout(() => load(force, attempt + 1), 1000);
      return;
    }
    if (!force && videoId === lastVideo) return;
    const tracks = captionTracks(pr);
    if (!tracks.length) {
      // captions may arrive a bit later than the rest of the player response
      if (attempt < 3) retryTimer = setTimeout(() => load(force, attempt + 1), 2000);
      else post({ videoId, lines: [], error: 'no_captions' });
      return;
    }
    lastVideo = videoId;
    const track = chooseTrack(tracks, audioLang(pr));
    const lang = (track.languageCode || '').slice(0, 2);
    const lines = await readTrack(videoId, track);
    if (lines.length) post({ videoId, lang, kind: track.kind || 'manual', lines });
    else post({ videoId, lines: [], error: 'need_cc' });
  }

  let overlayCaptionRead;
  async function loadOverlay(videoId, requestId, translation = false, attempt = 0) {
    const reply = (payload) => window.postMessage({
      __subtitleTutor: translation ? 'yt-translation-transcript' : 'yt-overlay-transcript',
      videoId, requestId, lines: [], ...payload,
    }, '*');
    if (currentVideoId() !== videoId) return reply({ error: 'video_changed' });
    const response = playerResponse();
    const tracks = captionTracks(response);
    if ((!response || !tracks.length) && attempt < 8) {
      setTimeout(() => loadOverlay(videoId, requestId, translation, attempt + 1), 500);
      return;
    }
    const track = translation ? chooseTrack(tracks, audioLang(response)) :
      tracks.find((t) => /^en(?:-|$)/i.test(t.languageCode || '') && t.kind !== 'asr');
    const lang = track?.languageCode?.slice(0, 2).toLowerCase();
    if (translation && lang !== 'en' && lang !== 'ru') {
      return reply({ error: track ? 'unsupported_language' : 'no_captions' });
    }
    if (!track) return reply({ error: 'no_english_author_captions' });
    const key = JSON.stringify([videoId, track.languageCode, track.kind, track.vssId]);
    // A fallback track can be the same author track the overlay is already loading.
    const promise = overlayCaptionRead?.key === key ? overlayCaptionRead.promise : readTrack(videoId, track).catch(() => []);
    if (!translation) overlayCaptionRead = { key, promise };
    const lines = await promise;
    if (!lines.length && overlayCaptionRead?.promise === promise) overlayCaptionRead = null;
    if (currentVideoId() !== videoId) return reply({ error: 'video_changed' });
    if (!lines.length) return reply({ error: 'need_cc' });
    reply({ lang: translation ? lang : track.languageCode, kind: track.kind || 'manual', lines });
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    if (e.data?.__subtitleTutor === 'yt-meta-request') publishMeta();
    if (e.data?.__subtitleTutor === 'yt-refetch') {
      active = true;
      load(true);
    }
    if (e.data?.__subtitleTutor === 'yt-overlay-request') {
      void loadOverlay(e.data.videoId, e.data.requestId);
    }
    if (e.data?.__subtitleTutor === 'yt-translation-request') {
      void loadOverlay(e.data.videoId, e.data.requestId, true);
    }
  });
  document.addEventListener('yt-navigate-finish', () => {
    publishMeta();
    if (active) setTimeout(() => load(false), 800);
  });
  publishMeta();
})();
