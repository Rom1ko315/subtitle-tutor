// Content script (all frames): finds the main <video>, controls it, reports its state and subtitles
// (textTracks / DOM subtitle elements) to the side panel, and catches hotkeys.
// Panel features use its heartbeat. The watch journal runs independently.
(() => {
  if (window.__subtitleTutorCS) return;
  window.__subtitleTutorCS = true;

  const isTop = window === window.top;
  let panelSeenAt = 0;          // last heartbeat from the side panel
  let main = null;              // main video of this frame
  let mainScore = 0;
  let lastTime = 0;             // currentTime before a seek
  let ourSeekUntil = 0;         // seeks we initiated (not the user's)
  let ourPauseUntil = 0;
  let duckedFrom = null;        // original volume while ducked
  let reportTimer = null;
  let lastDomText = '';
  let domObserver = null;
  const sentTracks = new Map(); // track -> cue count sent

  const panelActive = () => Date.now() - panelSeenAt < 20000;
  const alive = () => !!(chrome.runtime && chrome.runtime.id);
  const { isYouTubeHost, isLanguageRuleHost, youtubeId, subtitleChannelKey, webVideoId } = globalThis.ST_VideoId;
  const isYouTube = isYouTubeHost(location.hostname);
  const { createWatchAccumulator, classifyLang } = globalThis.ST_Watch;
  const { FRAME_LEASE_MS, selectFrameOwners } = globalThis.ST_FrameOwners;
  const WATCH_PERIOD_MS = 15_000;
  const pendingWatch = new Map();
  let ytMeta = null;
  let ytMetaPage = '';
  let watchSession = null;
  const watchFrames = new Map();
  let watchOwner = null;        // null means the top frame
  let watchGrantedAt = -Infinity;
  let watchAdvertised = false;
  let subtitleOwner = null;
  let subtitleGrantedAt = -Infinity;

  function watchPlaying() {
    return main && !main.paused && !main.ended && !main.seeking && main.readyState >= 3;
  }

  function updateFrameOwners(score, nowMs, candidateFrame) {
    const audibleScore = watchPlaying() && !main.muted && main.volume > 0 && main.playbackRate > 0 ? score : 0;
    if (!isTop) {
      if (score || watchAdvertised) {
        send({ type: 'cs:frame-candidate', score: audibleScore, subtitleScore: score });
        watchAdvertised = score > 0;
      }
      return;
    }

    const { watch, subtitles, expired } = selectFrameOwners(watchFrames, audibleScore, score, nowMs);
    const changed = watch !== watchOwner || subtitles !== subtitleOwner;
    for (const id of expired) watchFrames.delete(id);
    const notify = new Set();
    if (watch !== watchOwner) {
      notify.add(watchOwner);
      notify.add(watch);
    }
    if (subtitles !== subtitleOwner) {
      notify.add(subtitleOwner);
      notify.add(subtitles);
    }
    watchOwner = watch;
    subtitleOwner = subtitles;
    if (candidateFrame === watch || candidateFrame === subtitles) notify.add(candidateFrame);
    for (const frame of notify) {
      if (frame) send({ type: 'cs:frame-owners', frame, watch: frame === watch, subtitles: frame === subtitles });
    }
    return changed;
  }

  async function deliverWatch(pending, nowMs) {
    pending.retryAt = nowMs + WATCH_PERIOD_MS;
    try {
      const ack = await chrome.runtime.sendMessage({ type: 'cs:watch', item: pending.item });
      if (ack?.ok === true) pendingWatch.delete(pending.item.id);
    } catch {}
  }

  function flushWatch() {
    if (!watchSession) return;
    const seconds = watchSession.accumulator.drain();
    const nowMs = performance.now();
    const { startedAt, sampledAt: endedAt } = watchSession;
    watchSession.startedAt = endedAt;
    watchSession.lastFlush = nowMs;
    queueWatch(watchSession.item, seconds, startedAt, endedAt, nowMs);
  }

  // Reading and playback share the same batching and retry path.
  function queueWatch(item, seconds, startedAt, endedAt, nowMs) {
    if (!seconds) return;
    // getRandomValues is also available on HTTP pages.
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const pending = { item: { ...item, id, seconds, startedAt, endedAt } };
    pendingWatch.set(id, pending);
    void deliverWatch(pending, nowMs);
  }

  function watchTick(nowMs = performance.now()) {
    const ownsVideo = isTop ? watchOwner === null : nowMs - watchGrantedAt <= FRAME_LEASE_MS;
    if (!main || !ownsVideo) {
      flushWatch();
      watchSession = null;
      return;
    }

    const url = new URL(location.href);
    const urlVideoId = isYouTube && (url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1]);
    const meta = isYouTube && (!urlVideoId || ytMeta?.videoId === urlVideoId) ? ytMeta : null;
    const videoId = urlVideoId || meta?.videoId || '';
    const key = videoId || url.pathname + url.search;
    const site = url.hostname;
    const date = new Date();
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const lang = classifyLang(isYouTube ? meta || {} : { audioLang: document.documentElement.lang });
    const item = {
      kind: 'video', site, channelId: meta?.channelId || site, channel: meta?.channel || site,
      videoId: lang === 'en' ? videoId : '', title: lang === 'en' ? meta?.title || '' : '', lang, day,
    };

    if (watchSession && (watchSession.video !== main || watchSession.src !== main.currentSrc ||
        watchSession.key !== key || watchSession.item.day !== day ||
        (watchSession.item.lang !== 'unknown' && watchSession.item.lang !== lang))) {
      flushWatch();
      watchSession = null;
    }
    watchSession ??= {
      video: main, src: main.currentSrc, key, accumulator: createWatchAccumulator(),
      lastFlush: nowMs, startedAt: date.getTime(),
    };
    watchSession.item = item;
    watchSession.sampledAt = date.getTime();
    watchSession.accumulator.tick({
      nowMs, playing: watchPlaying(),
      muted: main.muted, volume: main.volume, rate: main.playbackRate, visible: !document.hidden,
    });
    if (nowMs - watchSession.lastFlush >= WATCH_PERIOD_MS) flushWatch();
  }

  function send(msg) {
    if (!alive()) return stop();
    if (msg.type === 'cs:event' && !panelActive()) return;
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      stop();
    }
  }

  function stop() {
    flushWatch();
    watchSession = null;
    clearTimeout(reportTimer);
    clearTimeout(videoScanTimer);
    videoObserver.disconnect();
    domObserver && domObserver.disconnect();
    adObserver?.disconnect();
    closeSubtitlePort();
    subVideo = null;
    hideMarkDot();
    clearTimeout(flashNote?.timer);
    clearTimeout(flashNote?.loadTimer);
    flashNote = null;
    clearTimeout(translationPause.timer);
    if (overlayFrame) cancelAnimationFrame(overlayFrame);
    overlayFrame = 0;
    overlay?.resize.disconnect();
    overlay?.host.remove();
    overlay = null;
  }

  // ---------------- video discovery ----------------
  const VIDEO_SCAN_MS = 5000;
  let lastVideoScan = -Infinity;
  let videos = [];
  let videoScanTimer;
  const videoObserver = new MutationObserver((changes) => {
    const addedVideo = changes.some(({ addedNodes }) => Array.from(addedNodes).some((node) =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches('video') || node.querySelector('video'))));
    if (!addedVideo) return;
    clearTimeout(videoScanTimer);
    videoScanTimer = setTimeout(() => {
      lastVideoScan = -Infinity;
      reportTick();
    }, 150);
  });

  function allVideos(root = document, out = []) {
    root.querySelectorAll('video').forEach((v) => out.push(v));
    // Some players keep the video inside open shadow roots.
    if (out.length === 0) {
      root.querySelectorAll('*').forEach((el) => el.shadowRoot && allVideos(el.shadowRoot, out));
    }
    return out;
  }

  function score(v) {
    const r = v.getBoundingClientRect();
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    if (area < 160 * 90) return 0;
    const playing = !v.paused && !v.ended && v.readyState > 2;
    return area * (playing ? 3 : 1) * (v.duration > 0 && isFinite(v.duration) ? 1 : 0.3) * (v.muted ? 0.6 : 1);
  }

  function state(v = main) {
    if (!v) return null;
    return {
      t: v.currentTime,
      d: isFinite(v.duration) ? v.duration : 0,
      paused: v.paused,
      // playing but waiting for data: the time stands still, the panel must not run it forward
      stalled: !v.paused && !v.ended && (v.readyState < 3 || v.seeking),
      rate: v.playbackRate,
      vol: duckedFrom != null ? duckedFrom : v.volume,
      muted: v.muted,
      ducked: duckedFrom != null,
      wall: Date.now(),
    };
  }

  function pickMain() {
    const now = performance.now();
    if (now - lastVideoScan >= VIDEO_SCAN_MS) {
      videos = allVideos();
      lastVideoScan = now;
    }
    let best = null;
    let bestScore = 0;
    for (const v of videos) {
      if (!v.isConnected) continue;
      const s = score(v);
      if (s > bestScore) {
        best = v;
        bestScore = s;
      }
    }
    if (best !== main) {
      const hadMain = !!main;
      if (main) detach(main);
      main = best;
      if (main) attach(main);
      else domObserver?.disconnect();
      if (main && !hadMain && reportTimer) {
        clearTimeout(reportTimer);
        reportTimer = setTimeout(reportTick, 1000);
      }
    }
    mainScore = bestScore;
    return bestScore;
  }

  const handlers = {
    timeupdate: () => {
      if (!main.seeking) lastTime = main.currentTime;
      renderOverlay();
    },
    seeking: () => {
      clearOverlayForSeek();
      const byUs = Date.now() < ourSeekUntil;
      send({ type: 'cs:event', event: 'seek', from: lastTime, to: main.currentTime, byUs, state: state(), isTop });
      lastTime = main.currentTime;
    },
    play: () => {
      renderOverlay();
      send({ type: 'cs:event', event: 'play', state: state(), isTop });
    },
    pause: () => {
      renderOverlay();
      send({ type: 'cs:event', event: 'pause', byUs: Date.now() < ourPauseUntil, state: state(), isTop });
    },
    ratechange: () => send({ type: 'cs:event', event: 'ratechange', state: state(), isTop }),
    ended: () => send({ type: 'cs:event', event: 'ended', state: state(), isTop }),
    waiting: () => send({ type: 'cs:event', event: 'waiting', state: state(), isTop }),
    playing: () => send({ type: 'cs:event', event: 'playing', state: state(), isTop }),
    seeked: () => {
      renderOverlay();
      send({ type: 'cs:event', event: 'seeked', state: state(), isTop });
    },
    loadedmetadata: () => {
      sentTracks.clear();
      scanTracks();
      syncSubtitles();
    },
  };

  const watchSampleEvents = ['playing', 'waiting', 'seeking', 'seeked', 'ratechange', 'volumechange', 'loadedmetadata'];
  const watchFlushEvents = ['pause', 'ended'];
  const sampleWatch = () => watchTick();
  function sampleAndFlushWatch() {
    watchTick();
    flushWatch();
  }

  function attach(v) {
    for (const [ev, fn] of Object.entries(handlers)) v.addEventListener(ev, fn);
    for (const ev of watchSampleEvents) v.addEventListener(ev, sampleWatch);
    for (const ev of watchFlushEvents) v.addEventListener(ev, sampleAndFlushWatch);
    v.textTracks && v.textTracks.addEventListener('addtrack', scanTracks);
    lastTime = v.currentTime;
    sentTracks.clear();
    scanTracks();
    observeDomSubs();
  }
  function detach(v) {
    for (const [ev, fn] of Object.entries(handlers)) v.removeEventListener(ev, fn);
    for (const ev of watchSampleEvents) v.removeEventListener(ev, sampleWatch);
    for (const ev of watchFlushEvents) v.removeEventListener(ev, sampleAndFlushWatch);
    v.textTracks && v.textTracks.removeEventListener('addtrack', scanTracks);
  }

  function report(score) {
    if (!panelActive() || !alive()) return;
    const s = score ?? pickMain();
    if (main) {
      const { channelId, channel } = markMetadata();
      send({ type: 'cs:video', isTop, frameUrl: location.href, score: s, state: state(), channelId, channel });
      scanTracks();
    } else if (isTop) {
      send({ type: 'cs:video', isTop, frameUrl: location.href, score: 0, state: null });
    }
  }

  // ---------------- subtitles: textTracks ----------------
  function scanTracks() {
    if (!main || !main.textTracks || !panelActive()) return;
    const tracks = [...main.textTracks].filter((t) => t.kind === 'subtitles' || t.kind === 'captions');
    if (!tracks.length) return;
    // Load cues without showing them: disabled -> hidden. The user's visible track stays "showing".
    for (const t of tracks) if (t.mode === 'disabled') t.mode = 'hidden';
    const pref = (t) => (t.mode === 'showing' ? 0 : /^(en|ru)/i.test(t.language || '') ? 1 : 2);
    const t = tracks.sort((a, b) => pref(a) - pref(b))[0];
    const cues = t.cues ? [...t.cues] : [];
    if (!cues.length || sentTracks.get(t) === cues.length) return;
    sentTracks.set(t, cues.length);
    const lines = cues
      .map((c) => ({ start: c.startTime, end: c.endTime, text: cleanCue(c.text || '') }))
      .filter((l) => l.text);
    send({ type: 'cs:cues', isTop, lang: (t.language || '').slice(0, 2).toLowerCase(), label: t.label, lines });
  }

  function cleanCue(s) {
    return s.replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
  }

  // ---------------- subtitles: DOM elements over the video ----------------
  const TIME_RE = /^[\d\s:./-]+$/;
  // Words of the site's (and an embedding page's) host name, e.g. rezka-ua.org -> ["rezka"].
  const SITE_WORDS = [location.hostname, ...[...(location.ancestorOrigins || [])].map((o) => o.replace(/^\w+:\/\//, ''))]
    .flatMap((h) => h.toLowerCase().split(/[.:-]/))
    .filter((w) => w.length >= 4 && !['www', 'html', 'player', 'video', 'online', 'films'].includes(w));

  function shown(el) {
    for (let e = el, d = 0; e && d < 12; e = e.parentElement, d++) {
      const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.1) return false;
    }
    return true;
  }
  // Menus have clickable entries; subtitles do not. Checks the element and its near ancestors below
  // the player (Playerjs' CC menu: a plain "Субтитры" header next to clickable "Русский / English").
  function clickable(el) {
    const ptr = (x) => getComputedStyle(x).cursor === 'pointer';
    for (let e = el, d = 0; e && d < 4 && !e.contains(main); e = e.parentElement, d++) {
      if (ptr(e) || [...e.querySelectorAll('*')].some(ptr)) return true;
    }
    return false;
  }
  // YouTube: only its own caption segments; time, chapter, buttons and tooltips are never subtitles.
  function youtubeCaptionText() {
    const parts = [];
    document.querySelectorAll('.ytp-caption-window-container .ytp-caption-segment').forEach((el) => {
      const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (text && shown(el)) parts.push(text);
    });
    return parts.join(' ').slice(0, 300);
  }
  function domSubtitleText() {
    if (!main) return '';
    if (isYouTube) return youtubeCaptionText();
    const vr = main.getBoundingClientRect();
    if (vr.width < 100) return '';
    const known = document.querySelectorAll(
      '.vjs-text-track-display, .jw-text-track-container, .plyr__captions, .shaka-text-container, .dplayer-subtitle, ' +
        '.art-subtitle, .mejs__captions-layer, .fp-captions, [class*="subtitle" i], [class*="caption" i], [id*="subtitle" i]'
    );
    let best = '';
    let bestScore = 0;
    const consider = (el) => {
      if (!el) return;
      // An ancestor that also holds the video is the player itself (YouTube's #movie_player has a
      // "...-control-..." class), not a control.
      const ui = el.closest('button, [role="button"], [class*="control" i], [class*="menu" i], [class*="settings" i]');
      if (ui && !ui.contains(main)) return;
      const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (text.length < 2 || text.length > 300 || TIME_RE.test(text) || !/\p{L}/u.test(text)) return;
      // the site's logo over the video ("HDREZKA" on rezka-ua.org)
      if (text.length < 40 && SITE_WORDS.some((w) => text.toLowerCase().replace(/[^\p{L}\d]/gu, '').includes(w))) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      // Must overlap the video's lower 60 %, and be roughly centered.
      const overlaps = r.bottom > vr.top + vr.height * 0.4 && r.top < vr.bottom && r.right > vr.left && r.left < vr.right;
      if (!overlaps) return;
      const cx = (r.left + r.right) / 2;
      const centered = 1 - Math.min(1, Math.abs(cx - (vr.left + vr.right) / 2) / (vr.width / 2));
      if (centered < 0.5) return; // player menus sit at a side
      if (!shown(el) || clickable(el)) return;
      const s = centered * 2 + (r.top - vr.top) / vr.height + (known.length ? 0 : 0) + Math.min(text.length, 80) / 80;
      if (s > bestScore) {
        bestScore = s;
        best = text;
      }
    };
    known.forEach(consider);
    if (!best) {
      // Generic players (e.g. Playerjs on HDRezka): leaf-ish elements inside the player container.
      const box = main.parentElement && main.parentElement.parentElement ? main.parentElement.parentElement : main.parentElement;
      if (box) box.querySelectorAll('div, span, p, pjsdiv').forEach((el) => el.childElementCount <= 3 && consider(el));
    }
    return best;
  }

  let domTimer = null;
  function observeDomSubs() {
    domObserver && domObserver.disconnect();
    if (!main) return;
    const root = main.parentElement?.parentElement?.parentElement || document.body;
    domObserver = new MutationObserver(() => {
      if (domTimer || !panelActive()) return;
      domTimer = setTimeout(() => {
        domTimer = null;
        const text = domSubtitleText();
        if (text && text !== lastDomText) {
          lastDomText = text;
          send({ type: 'cs:domsub', isTop, text, time: main ? main.currentTime : 0 });
        } else if (!text) lastDomText = '';
      }, 150);
    });
    domObserver.observe(root, { childList: true, subtree: true, characterData: true });
  }

  // ---------------- commands from the side panel ----------------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'frame:candidate' && isTop) {
      const { frameId, documentId } = msg.frame;
      const previous = watchFrames.get(frameId);
      const frame = previous?.frame.documentId === documentId ? previous.frame : msg.frame;
      const now = performance.now();
      if (msg.score || msg.subtitleScore) {
        watchFrames.set(frameId, { frame, score: msg.score, subtitleScore: msg.subtitleScore, seen: now, url: msg.url });
      } else if (previous?.frame === frame) {
        watchFrames.delete(frameId);
      }
      if (updateFrameOwners(mainScore, now, frame)) {
        watchTick(now);
        readingTick(now);
        syncSubtitles();
      }
      return;
    }
    if (msg.type === 'frame:owners' && !isTop) {
      const ownedSubtitles = ownsSubtitleVideo();
      const now = performance.now();
      watchGrantedAt = msg.watch ? now : -Infinity;
      subtitleGrantedAt = msg.subtitles ? now : -Infinity;
      watchTick(now);
      if (ownedSubtitles !== ownsSubtitleVideo()) syncSubtitles();
      return;
    }
    if (msg.type === 'frame:key' && !isTop) {
      if (!main || !ownsSubtitleVideo() || editableFocus()) return;
      if (MARK_KEYS.has(msg.key)) {
        const key = MARK_KEYS.get(msg.key);
        const reading = selectedReadingMark();
        void (reading ? saveReadingMark(key, reading) : makeMark(key, main)).catch(() => {});
      }
      else handleSubtitleKey(msg.key);
      return;
    }
    if (msg.type === 'mark:make') {
      if (editableFocus()) return;
      const key = msg.key === 'm' ? 'KeyM' : msg.key === 'right' ? 'ArrowRight' : 'Mark';
      // Text outside the player takes priority over forwarding to a video frame.
      if (!main) pickMain();
      const reading = selectedReadingMark();
      if (reading) {
        saveReadingMark(msg.key, reading).then(sendResponse, () => sendResponse(null));
        return true;
      }
      if (forwardOwnerKey(key) || !ownsSubtitleVideo()) return;
      if (!main) return;
      makeMark(msg.key, main).then(sendResponse, () => sendResponse(null));
      return true;
    }
    if (msg.type === 'mark:capture-lines' && main && location.href === msg.url) {
      if (subVideo?.key !== webVideoId(location.href)) syncSubtitles();
      if (!subVideo) return;
      subVideo.capture = createCueTrack(mergeCueLines(subVideo.capture?.lines || [], msg.lines).slice(-400));
      subVideo.captureLag = msg.lag;
      return;
    }
    if (msg.type === 'panel:hello') {
      const wasActive = panelActive();
      panelSeenAt = Date.now();
      if (!wasActive) report();
      return;
    }
    if (msg.type === 'panel:bye') {
      panelSeenAt = 0;
      unduck();
      return;
    }
    if (msg.type === 'asr:panel-connect') {
      if (!main) pickMain();
      syncSubtitles();
      if (subVideo) {
        panelConnecting = true;
        ensureSubtitlePort();
      }
      sendResponse({ source: subVideo?.source });
      return;
    }
    if (msg.type === 'asr:toggle-subs') {
      if (!editableFocus()) routeSubtitleKey('KeyC');
      return;
    }
    if (msg.type === 'display:state') {
      // Only the frame whose video gets the subtitles answers; no answer means no video.
      if (!main || !ownsSubtitleVideo()) return;
      if (subVideo?.key !== webVideoId(location.href)) syncSubtitles();
      if (!subVideo) return;
      sendResponse(displayState());
      return;
    }
    if (msg.type === 'yt:refetch' && isTop) {
      // the panel may ask before its first heartbeat; the answer must not be dropped
      panelSeenAt = Date.now();
      window.postMessage({ __subtitleTutor: 'yt-refetch' }, '*');
      return;
    }
    if (msg.type !== 'cmd') return;
    if (!main) pickMain();
    const v = main;
    if (!v) {
      sendResponse({ ok: false, error: 'no video' });
      return;
    }
    const clamp = (t) => Math.max(0, Math.min(isFinite(v.duration) ? v.duration - 0.1 : t, t));
    switch (msg.cmd) {
      case 'play':
        v.play().catch(() => {});
        break;
      case 'pause':
        ourPauseUntil = Date.now() + 800;
        v.pause();
        break;
      case 'toggle':
        v.paused ? v.play().catch(() => {}) : v.pause();
        break;
      case 'seekRel':
        ourSeekUntil = Date.now() + 1000;
        v.currentTime = clamp(v.currentTime + Number(msg.value || 0));
        break;
      case 'seekTo':
        ourSeekUntil = Date.now() + 1000;
        v.currentTime = clamp(Number(msg.value || 0));
        break;
      case 'rate':
        v.playbackRate = Math.max(0.25, Math.min(2, Number(msg.value) || 1));
        break;
      case 'duck':
        if (duckedFrom == null) duckedFrom = v.volume;
        v.volume = Math.max(0, Math.min(1, duckedFrom * (msg.value ?? 0.2)));
        break;
      case 'unduck':
        unduck();
        break;
      case 'state':
        break;
    }
    sendResponse({ ok: true, state: state() });
  });

  function unduck() {
    if (duckedFrom != null && main) main.volume = duckedFrom;
    duckedFrom = null;
  }

  // ---------------- subtitles over the video ----------------
  const { createCueTrack, cueIndex, markNeighbours, sameMarkLine, mergeCueLines, replaceCueLines } = globalThis.ST_Cues;
  const { buildSentences, sentenceAt, nextToTranslate } = globalThis.ST_Sentences;
  const { compile: compilePool, pieces: poolPieceList } = globalThis.ST_PoolMatch;
  const POOL_ASK_MS = 60_000;
  let poolMatcher = null; // null: highlighting off or no active pool terms
  let poolVersion = null;
  let poolAskedAt = -Infinity;
  let poolAsking = false;
  const poolReported = new Set(); // lines already reported as seen on this page
  let poolReportedUrl = location.href;
  const emptyTrack = createCueTrack([]);
  let subVideo = null;
  let subChoices = {}; // subsByChannel: {channelId | host: true | false}
  let subLangs = {};    // subsByLang: {en: true} — auto-start languages (lib/display.js)
  let preferencesReady = false;
  let asrPort = null;
  let bgAsrOn = false;
  let panelConnecting = false;
  let overlay = null;
  // «Оригинал» / «Перевод» per video language (lib/display.js); written through the background.
  const {
    displaySet, withDisplay, isEmptySet, anySet, resolveVideoLanguage, toggleOverlay, toggleTranslation,
    autoLang, autoStartReason, rememberChoice,
  } = globalThis.ST_Display;
  let displayPrefs = {};
  // A failed translation pauses it on this page and retries by itself; the stored choice stays.
  const translationPause = { until: 0, streak: 0, timer: 0, reason: '', gb: '?' };
  const FLASH_MS = 1600;
  const FLASH_LOADING_MS = 30_000;
  let flashNote = null; // short confirmation over the video, then a loading hint
  const translations = new Map(); // translationKey(line) -> translated text
  const translationAttempts = new Map(); // failed attempts and best available text by key
  let translationGeneration = 0;
  let translationCue;
  let canRetryShownCue = false;
  let translationNotice = null; // why the translation mode switched itself off
  let overlayFrame = 0;
  let overlayStrings = null;
  let overlayLang = 'ru';
  let markDotTimer = 0;
  const acceptMarkKey = globalThis.ST_MarkKey.createMarkKeyFilter();
  let observedPlayer = null;
  let adWasShowing = false;
  const adObserver = isYouTube ? new MutationObserver(updateYouTubeAd) : null;

  chrome.storage.local.get(['subsByChannel', 'subsByLang', 'settings', 'display']).then(({ subsByChannel, subsByLang, settings, display }) => {
    subChoices = subsByChannel || {};
    subLangs = subsByLang || {};
    displayPrefs = display || {};
    overlayLang = settings?.uiLang || 'ru';
    preferencesReady = true;
    syncSubtitles();
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) {
      overlayLang = changes.settings.newValue?.uiLang || 'ru';
      overlayStrings?.setLang(overlayLang);
      if (overlay) labelOverlay();
    }
    if (changes.subsByChannel || changes.subsByLang) {
      if (changes.subsByChannel) subChoices = changes.subsByChannel.newValue || {};
      if (changes.subsByLang) subLangs = changes.subsByLang.newValue || {};
      syncSubtitles();
    }
    if (changes.display) {
      const wanted = translationWanted();
      displayPrefs = changes.display.newValue || {};
      if (!wanted && translationWanted()) {
        resumeTranslation();
        allowTranscriptRetry(subVideo);
      }
      syncSubtitles();
    }
    if (changes.translationsResetAt) {
      translationGeneration++;
      translations.clear();
      translationAttempts.clear();
      subVideo?.sentenceMode?.done.clear();
      subVideo?.sentenceMode?.retryAt.clear();
      subVideo?.sentenceMode?.unsure.clear();
      subVideo?.sentenceMode?.failures.clear();
      subVideo?.sentenceMode?.failedSince.clear();
      renderOverlay();
    }
  });

  function ownsSubtitleVideo() {
    return isTop ? subtitleOwner === null : performance.now() - subtitleGrantedAt <= FRAME_LEASE_MS;
  }

  function editableFocus(event) {
    const editable = (el) => el instanceof HTMLElement &&
      (el.matches('input, textarea, select, [role="textbox"]') || el.isContentEditable);
    return document.designMode === 'on' || editable(document.activeElement) || event?.composedPath().some(editable);
  }

  function forwardOwnerKey(key, repeat) {
    if (!isTop || !subtitleOwner) return false;
    const now = performance.now();
    const candidate = watchFrames.get(subtitleOwner.frameId);
    if (candidate?.frame !== subtitleOwner || now - candidate.seen > FRAME_LEASE_MS) {
      updateFrameOwners(mainScore, now);
      if (!subtitleOwner) return false;
    }
    if (!repeat) send({ type: 'cs:owner-key', frame: subtitleOwner, key });
    return true;
  }

  function routeSubtitleKey(key, repeat = false) {
    if (forwardOwnerKey(key, repeat)) return true;
    if (!main && !repeat) pickMain();
    if (!main || !ownsSubtitleVideo()) return false;
    if (!repeat) handleSubtitleKey(key);
    return true;
  }

  function handleSubtitleKey(key) {
    // A tab left open while the extension was reloaded: its script is cut off; sending would stop it midway.
    if (!alive()) return stop();
    if (!main || !ownsSubtitleVideo()) return;
    syncSubtitles();
    const s = subVideo;
    if (!s) return;
    const running = s.enabled;
    s.byKey = true; // an empty set found later is explained over the video
    // A language known only from the recognized lines may be stale (a dub switched on a Whisper site):
    // turning on runs recognition once more to find it again.
    if (!running && !s.lang && s.streamLang) s.streamLang = undefined;
    if (key === 'KeyC') {
      const action = toggleOverlay(running, chosenSet(s));
      if (action.overlay !== undefined) s.choice = action.overlay;
      if (action.overlay) resumeTranslation();
      syncSubtitles();
      if (subVideo !== s) return;
      flash(action.flash, action.overlay === true);
    } else if (key === 'KeyT') {
      const action = toggleTranslation(running, chosenSet(s));
      if (action.trans !== undefined) rememberDisplay(s, { trans: action.trans });
      if (subVideo !== s) return;
      if (action.trans) {
        resumeTranslation();
        allowTranscriptRetry(s);
      }
      if (action.overlay !== undefined) s.choice = action.overlay;
      syncSubtitles();
      if (subVideo !== s) return;
      flash(action.flash, action.trans === true);
    }
  }

  // ---------------- what the overlay shows («Оригинал» / «Перевод») ----------------
  function youtubeAudioLang(s) {
    const meta = isYouTube && ytMetaPage === s.key && (!s.youtubeId || ytMeta?.videoId === s.youtubeId) ? ytMeta : null;
    return meta?.audioLang;
  }

  const russianAudio = (s) => /^ru(?:[-_]|$)/i.test(youtubeAudioLang(s) || '');

  // The language for the auto-start: only the YouTube audio of this video, only on a watch page of the
  // top frame (Shorts, embeds and other sites go by the channel / host). Null while unknown.
  function autoStartLang(s) {
    if (!isTop || !isYouTube || !isLanguageRuleHost(location.hostname) || !s?.youtubeId || location.pathname !== '/watch') return null;
    return autoLang(youtubeAudioLang(s));
  }

  // YouTube audio or the author captions lock the language for the video; on other sites it follows
  // the recognized lines (an audio track switch changes it). Unknown until then: nothing is painted.
  function videoLang(s = subVideo) {
    if (!s) return null;
    const { lang, locked } = resolveVideoLanguage(s.lang, {
      audioLang: youtubeAudioLang(s),
      authorLang: s.author?.lines.length ? s.authorLang : '',
      streamLang: s.streamLang,
    });
    if (locked) s.lang = lang;
    // Alt+T pressed before the language was known: remember it for the language now found.
    if (lang && s.pendingTrans !== undefined) {
      const trans = s.pendingTrans;
      s.pendingTrans = undefined;
      if (displaySet(displayPrefs, lang).trans !== trans) {
        displayPrefs = withDisplay(displayPrefs, lang, { trans });
        send({ type: 'cs:display', lang, patch: { trans } });
      }
    }
    return lang;
  }

  // What is painted: the set of the video language; nothing while it is unknown.
  function shownSet(s = subVideo) {
    const lang = videoLang(s);
    return lang ? displaySet(displayPrefs, lang) : { orig: false, trans: false };
  }

  // What decides whether the lines run and what the hotkeys do: while the language is unknown,
  // either language's set (with a pending Alt+T).
  function chosenSet(s = subVideo) {
    const lang = videoLang(s);
    if (lang) return displaySet(displayPrefs, lang);
    const set = anySet(displayPrefs);
    if (s?.pendingTrans !== undefined) set.trans = s.pendingTrans;
    return set;
  }

  function rememberDisplay(s, patch) {
    const lang = videoLang(s);
    if (!lang) {
      if (typeof patch.trans === 'boolean') s.pendingTrans = patch.trans;
      return;
    }
    displayPrefs = withDisplay(displayPrefs, lang, patch);
    send({ type: 'cs:display', lang, patch });
  }

  const translationWanted = () => !!subVideo?.enabled && shownSet(subVideo).trans;

  function resumeTranslation() {
    clearTimeout(translationPause.timer);
    translationPause.until = 0;
    translationPause.streak = 0;
    translationPause.reason = '';
    translationNotice = null;
  }

  // One short message over the video (≤ FLASH_MS), optionally followed by a loading hint that ends at
  // the first line / translation or after FLASH_LOADING_MS. No sound, nothing that stays.
  function flash(key, loading = false) {
    if (!main) return;
    if (!overlay) createOverlay();
    clearFlash();
    const now = Date.now();
    flashNote = { key, until: now + FLASH_MS, loadUntil: loading ? now + FLASH_LOADING_MS : 0 };
    flashNote.timer = setTimeout(renderOverlay, FLASH_MS + 20);
    if (loading) flashNote.loadTimer = setTimeout(renderOverlay, FLASH_LOADING_MS + 20);
    renderOverlay();
  }

  // The lines start without a hotkey (auto-start by the channel, the site or the language): only the loading hint.
  function startLoading() {
    if (!main || flashNote?.loadUntil > Date.now()) return;
    if (!overlay) createOverlay();
    clearTimeout(flashNote?.loadTimer);
    flashNote = { key: flashNote?.key || '', until: flashNote?.until || 0, timer: flashNote?.timer,
      loadUntil: Date.now() + FLASH_LOADING_MS };
    flashNote.loadTimer = setTimeout(renderOverlay, FLASH_LOADING_MS + 20);
  }

  function clearFlash() {
    clearTimeout(flashNote?.timer);
    clearTimeout(flashNote?.loadTimer);
    flashNote = null;
  }

  // The loading hint ends at the first line / translation, or at a failure.
  function flashText(loadingKey, shownSomething, failed) {
    if (!flashNote) return '';
    const now = Date.now();
    if (now < flashNote.loadUntil && (failed || (!loadingKey && shownSomething))) flashNote.loadUntil = 0;
    const keys = [];
    if (now < flashNote.until && flashNote.key) keys.push(flashNote.key);
    if (now < flashNote.loadUntil && loadingKey) keys.push(loadingKey);
    if (!keys.length && now >= flashNote.loadUntil) flashNote = null;
    return overlayStrings ? keys.map((key) => overlayStrings.t(key)).join(' · ') : '';
  }

  // For the panel: the set, where the lines come from and what is going on.
  function displayState() {
    const s = subVideo;
    const lang = videoLang(s);
    const set = chosenSet(s);
    const track = overlayTrack();
    let state = 'off';
    if (s?.enabled) {
      if (s.streamStatus === 'offline' || s.streamStatus === 'error') state = s.streamStatus;
      else if (!track.lines.length) state = s.wantsStream ? 'starting' : 'loading';
      else if (set.trans && Date.now() < translationPause.until) state = 'paused';
      else if (set.trans && s.translating?.busy) state = 'translating';
      else state = 'on';
    } else if (s?.overlayOn) state = 'empty';
    return {
      video: true, lang, set, state, reason: translationPause.reason, gb: translationPause.gb,
      source: !s?.enabled ? '' : track === s.author ? 'youtube' : s.wantsStream ? 'asr' : '',
    };
  }

  function makeTrack(lines) {
    return createCueTrack(lines.filter((l) => Number.isFinite(l.start) && typeof l.text === 'string' && l.text.trim())
      .sort((a, b) => a.start - b.start));
  }

  function isYouTubeAd() {
    return isYouTube && !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
  }

  function updateYouTubeAd() {
    const adShowing = isYouTubeAd();
    if (adShowing === adWasShowing) return;
    adWasShowing = adShowing;
    if (adShowing) {
      clearOverlayForSeek();
      return;
    }
    if (bgAsrOn) setMseForwarding(true, true);
    reportSubtitleTime();
    renderOverlay();
  }

  function observeYouTubeAd() {
    if (!adObserver) return;
    const player = document.getElementById('movie_player');
    if (player === observedPlayer) return;
    adObserver.disconnect();
    observedPlayer = player;
    if (player) adObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
    updateYouTubeAd();
  }

  function followSubtitleVideo() {
    if (subVideo.video === main) return;
    subVideo.video = main;
    subVideo.capture = null;
    hideMarkDot();
    clearOverlayForSeek();
    if (overlay) {
      overlay.resize.disconnect();
      if (main) overlay.resize.observe(main);
    }
  }

  function updateSubtitleSource(url, key) {
    if (subVideo?.key === key) {
      followSubtitleVideo();
      return;
    }

    if (subVideo) {
      clearTimeout(subVideo.sentenceMode?.transcriptTimer);
      portSend({ type: 'cs:asr-leave' });
      setMseForwarding(false);
      // Nothing of the previous video carries over: its confirmation, its translation pause.
      clearFlash();
      resumeTranslation();
    }
    subVideo = main ? {
      video: null, key, youtubeId: isYouTube ? youtubeId(url) : null,
      source: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      enabled: false, stream: emptyTrack, sentenceMode: null, transcriptAttempts: 0,
      autoStart: null, // the auto-start waits for the background's answer (a repeat skips it once)
    } : null;
    if (subVideo) {
      followSubtitleVideo();
      checkAutoStart(subVideo);
    } else clearOverlayForSeek();
  }

  // A repeat opened from the panel: no auto-start for this video, once; the preferences stay.
  function checkAutoStart(s) {
    const done = (suppressed) => {
      if (subVideo !== s || s.autoStart !== null) return;
      s.autoStart = !suppressed;
      syncSubtitles();
    };
    try {
      chrome.runtime.sendMessage({ type: 'cs:subs-autostart', key: s.key })
        .then((reply) => done(reply?.suppressed === true), () => done(false));
    } catch {
      s.autoStart = true;
    }
  }

  function syncSubtitles() {
    const url = new URL(location.href);
    const key = webVideoId(url.href);
    updateSubtitleSource(url, key);
    observeYouTubeAd();
    const s = subVideo;
    if (!s || !alive()) return;
    const channel = subtitleChannelKey(url, ytMetaPage === key ? ytMeta : null);
    if (s.choice !== undefined) s.autoStart = true; // the owner's own key press ends a repeat's suppression
    const lang = autoStartLang(s);
    if (s.choice !== undefined && channel && preferencesReady) {
      const enabled = s.choice;
      ({ channels: subChoices, langs: subLangs } = rememberChoice({ channels: subChoices, langs: subLangs }, { channel, on: enabled, lang }));
      s.choice = undefined;
      send({ type: 'cs:subs-preference', channel, enabled, lang });
    }
    if (!main || !ownsSubtitleVideo()) {
      s.enabled = false;
      s.overlayOn = false;
      selectSubtitleStream(false);
      renderOverlay();
      return;
    }
    // The last key press on the channel / site wins; without one, the video language (YouTube watch pages).
    // A start by the language waits until the tab is shown; once started, hiding the tab does not stop it.
    const reason = s.autoStart === true ? autoStartReason({ channel, channels: subChoices, lang, langs: subLangs }) : '';
    if (reason === 'lang' && !document.hidden) s.langShown = true;
    s.overlayOn = !!(s.choice ?? (reason === 'channel' || (reason === 'lang' && s.langShown === true)));
    // The lines are fetched (and recognized) only when something of them is shown.
    const enabled = s.overlayOn && !isEmptySet(chosenSet(s));
    if (s.enabled && !enabled) clearOverlayForSeek();
    if (!s.enabled && enabled && chosenSet(s).trans) allowTranscriptRetry(s);
    const started = !s.enabled && enabled;
    s.enabled = enabled;
    if (started) startLoading();
    if (s.enabled) refreshPool();
    if (s.enabled && s.youtubeId && !s.captionRequest) {
      // Russian speech: English author captions are not the original line but the «Перевод» layer.
      if (russianAudio(s)) s.author = null;
      s.captionRequest = s.source;
      s.captionDeadline = Date.now() + 25_000;
      window.postMessage({ __subtitleTutor: 'yt-overlay-request', videoId: s.youtubeId, requestId: s.captionRequest }, '*');
    }
    const waitingForAuthor = s.youtubeId && s.author === undefined && Date.now() < s.captionDeadline;
    selectSubtitleStream(s.enabled && !s.author?.lines.length && !waitingForAuthor);
    renderOverlay();
    if (s.enabled) positionOverlay();
  }

  function portSend(message) {
    if (!asrPort || !subVideo) return;
    try { asrPort.postMessage({ ...message, source: subVideo.source }); } catch {}
  }

  function setMseForwarding(on, replay = false) {
    if (on !== bgAsrOn || replay) window.postMessage({ __stMse: on ? 'on' : 'off' }, '*');
    bgAsrOn = on;
  }

  function selectSubtitleStream(wanted) {
    if (!subVideo || subVideo.wantsStream === wanted) return;
    subVideo.wantsStream = wanted;
    if (!wanted) subVideo.streamStatus = null;
    if (asrPort) portSend({ type: 'cs:asr-select', overlay: wanted });
    else if (wanted) ensureSubtitlePort();
  }

  function ensureSubtitlePort() {
    if (asrPort || !subVideo || !alive()) return;
    const port = chrome.runtime.connect({ name: 'asr' });
    asrPort = port;
    port.onMessage.addListener((msg) => {
      if (asrPort !== port || msg.source !== subVideo?.source) return;
      if (msg.type === 'asr:state') {
        panelConnecting = false;
        setMseForwarding(msg.active, msg.replay);
        if (msg.active) reportSubtitleTime();
      } else if (msg.type === 'asr:stopped') {
        panelConnecting = false;
        setMseForwarding(false);
        subVideo.wantsStream = undefined;
        subVideo.stream = emptyTrack;
        subVideo.streamStatus = null;
        if ((msg.reason === 'tab-navigation' || msg.reason === 'document-navigation') &&
            subVideo.key === webVideoId(location.href)) syncSubtitles();
      } else if (msg.type === 'asr:lines') {
        subVideo.streamStatus = msg.status;
        if (msg.lines.length) {
          subVideo.stream = createCueTrack(replaceCueLines(subVideo.stream.lines, msg.lines));
          subVideo.streamLang = msg.lang;
        }
      }
      renderOverlay();
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (asrPort !== port) return;
      const retry = bgAsrOn || subVideo?.wantsStream || panelConnecting;
      asrPort = null;
      panelConnecting = !!retry;
      setMseForwarding(false);
      if (retry) setTimeout(ensureSubtitlePort, 250);
    });
    portSend({ type: 'cs:asr-select', overlay: subVideo.wantsStream === true });
  }

  function closeSubtitlePort() {
    const port = asrPort;
    asrPort = null;
    panelConnecting = false;
    port?.disconnect();
    setMseForwarding(false);
  }

  function reportSubtitleTime() {
    if (!bgAsrOn || !main || isYouTubeAd()) return;
    portSend({
      type: 'cs:time', t: main.currentTime, paused: main.paused || main.ended || main.seeking || main.readyState < 3,
      rate: main.playbackRate,
    });
  }

  function labelOverlay() {
    const status = overlay?.status;
    const state = status?.dataset.state;
    if (state && overlayStrings) status.setAttribute('aria-label', overlayStrings.t('overlay_asr_' + state));
  }

  function createOverlay() {
    const host = document.createElement('div');
    host.dataset.stSubsOverlay = '';
    host.hidden = true;
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial !important; position: fixed !important; z-index: 2147483647 !important;
        left: var(--st-left, 0px) !important; top: var(--st-top, 0px) !important;
        width: var(--st-width, 0px) !important;
        pointer-events: none !important; display: flex !important; flex-direction: column !important;
        align-items: center !important; gap: .15em !important; margin: 0 !important;
        padding: 0 !important; overflow: visible !important; border: 0 !important;
        background: transparent !important; color: white !important;
        transform: translateY(-100%) !important;
        font: 600 var(--st-font-size, 22px)/1.25 system-ui, sans-serif !important;
      }
      :host([hidden]), [hidden] { display: none !important; }
      .line, .translation {
        box-sizing: border-box; max-width: 90%; padding: .18em .48em; border-radius: .24em;
        overflow: hidden; overflow-wrap: anywhere; text-align: center; background: rgb(0 0 0 / 78%);
        display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      }
      .translation { font-weight: 500; font-size: .85em; color: #e2e2e2; }
      .translation[data-sentence] { -webkit-line-clamp: unset; }
      .word {
        all: unset; display: inline; cursor: pointer; pointer-events: auto;
      }
      .word:hover, .word:focus-visible { text-decoration: underline; }
      .pool {
        text-decoration: underline dotted currentColor; text-decoration-thickness: max(1px, .06em);
        text-underline-offset: .18em;
      }
      .status { width: .32em; height: .32em; border-radius: 50%; background: #e8ad52; box-shadow: 0 0 2px #111; }
      .status[data-state="offline"] { background: #a4a4a4; }
      .status[data-state="error"] { background: #e56b6b; }
      .mark-dot {
        position: absolute; right: 12px; bottom: var(--st-mark-bottom); width: 9px; height: 9px;
        border-radius: 50%; background: #fff; box-shadow: 0 0 3px 1px #111;
      }
      .flash {
        position: absolute; left: 50%; bottom: calc(var(--st-mark-bottom) - 6px); transform: translateX(-50%);
        max-width: 80%; padding: .2em .6em; border-radius: .3em; background: rgb(0 0 0 / 70%);
        font-weight: 500; font-size: max(12px, .62em); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
    `;
    const line = document.createElement('div');
    line.className = 'line';
    line.hidden = true;
    line.addEventListener('click', (event) => {
      const word = event.target.closest('.word');
      if (!word) return;
      event.stopPropagation();
      word.blur();
      void lookupOverlayWord(word.dataset.word);
    });
    const translated = document.createElement('div');
    translated.className = 'translation';
    translated.hidden = true;
    const status = document.createElement('div');
    status.className = 'status';
    status.setAttribute('role', 'status');
    status.hidden = true;
    const markDot = document.createElement('span');
    markDot.className = 'mark-dot';
    markDot.setAttribute('aria-hidden', 'true');
    markDot.hidden = true;
    const flashBox = document.createElement('div');
    flashBox.className = 'flash';
    flashBox.setAttribute('aria-live', 'polite');
    flashBox.hidden = true;
    root.append(style, line, translated, status, markDot, flashBox);
    const resize = new ResizeObserver(positionOverlay);
    resize.observe(main);
    overlay = { host, line, translated, status, markDot, flash: flashBox, resize };
    import(chrome.runtime.getURL('i18n.js')).then((strings) => {
      overlayStrings = strings;
      strings.setLang(overlayLang);
      labelOverlay();
      if (translationNotice || flashNote) renderOverlay();
    }).catch(() => {});
    positionOverlay();
  }

  function positionOverlay() {
    if (!overlay || !main || overlay.host.hidden) return;
    const { host } = overlay;
    const fullscreen = document.fullscreenElement;
    const parent = fullscreen?.contains(main) ? fullscreen : document.documentElement;
    if (host.parentNode !== parent) {
      if (host.matches(':popover-open')) host.hidePopover();
      parent.append(host);
    }
    // A fullscreen video is a replaced element; render its child in the top layer.
    if (parent === main && !host.matches(':popover-open')) {
      host.popover = 'manual';
      host.showPopover();
    } else if (parent !== main) {
      host.removeAttribute('popover');
    }
    const rect = main.getBoundingClientRect();
    host.style.setProperty('--st-left', rect.left + 'px');
    host.style.setProperty('--st-top', rect.bottom - rect.height * 0.1 + 'px');
    host.style.setProperty('--st-width', rect.width + 'px');
    host.style.setProperty('--st-mark-bottom', rect.height * 0.9 - 21 + 'px');
    host.style.setProperty('--st-font-size', Math.max(14, Math.min(42, rect.height * 0.049)) + 'px');
  }

  // english: pool terms are underlined (and reported as seen) on English lines only.
  function paintCue(text, english = false) {
    const { line } = overlay;
    const matcher = english && text ? poolMatcher : null;
    if (overlay.text === text && overlay.matcher === matcher) return;
    overlay.text = text;
    overlay.matcher = matcher;
    line.hidden = !text;
    const ranges = matcher ? matcher.match(text) : [];
    const words = (text || '').split(/([\p{L}\p{M}\p{N}]+(?:['’\u002D][\p{L}\p{M}\p{N}]+)*)/u);
    let at = 0;
    line.replaceChildren(...words.map((word, i) => {
      const from = at;
      at += word.length;
      if (i % 2 === 0) return poolPieces(word, from, ranges);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'word';
      button.dataset.word = word;
      button.append(poolPieces(word, from, ranges));
      return button;
    }));
    if (ranges.length) reportPoolSeen(text, ranges);
  }

  // A piece of the line starting at `from`; parts inside pool matches get a dotted underline.
  function poolPieces(part, from, ranges) {
    if (!ranges.length || !part) return document.createTextNode(part);
    const fragment = document.createDocumentFragment();
    for (const { text, pool, match } of poolPieceList(part, from, ranges)) {
      if (!pool) {
        fragment.append(text);
        continue;
      }
      const span = document.createElement('span');
      span.className = 'pool';
      span.dataset.pool = String(match);
      span.textContent = text;
      fragment.append(span);
    }
    return fragment;
  }

  // Active pool terms come from the background (cached there, refreshed every 5 min and after a review).
  function refreshPool() {
    const now = performance.now();
    if (poolAsking || now - poolAskedAt < POOL_ASK_MS || !alive()) return;
    poolAsking = true;
    poolAskedAt = now;
    chrome.runtime.sendMessage({ type: 'cs:pool-terms', version: poolVersion }).then((reply) => {
      if (!reply || reply.version === poolVersion || !Array.isArray(reply.terms)) return;
      poolVersion = reply.version;
      poolMatcher = reply.enabled === true && reply.terms.length ? compilePool(reply.terms) : null;
      renderOverlay();
    }).catch(() => {}).finally(() => {
      poolAsking = false;
    });
  }

  // Each shown line with a match is reported once per page; the background batches the reports.
  function reportPoolSeen(line, ranges) {
    if (location.href !== poolReportedUrl) {
      poolReported.clear();
      poolReportedUrl = location.href;
    }
    if (poolReported.has(line)) return;
    poolReported.add(line);
    if (poolReported.size > 2000) poolReported.delete(poolReported.values().next().value);
    send({ type: 'cs:pool-seen', terms: [...new Set(ranges.map((range) => range.term))], line });
  }

  function englishCue(track, cue) {
    if (!cue) return false;
    const lang = cue.lang || (track === subVideo?.author ? subVideo.authorLang : subVideo?.streamLang) || '';
    return /^en(?:-|$)/i.test(lang);
  }

  function overlayTrack() {
    if (!subVideo?.enabled) return emptyTrack;
    return subVideo.author?.lines.length ? subVideo.author : subVideo.wantsStream ? subVideo.stream : emptyTrack;
  }

  function renderOverlay() {
    const enabled = main && subVideo?.video === main && subVideo.enabled && ownsSubtitleVideo() &&
      isCurrentSubtitleVideo(subVideo) && !main.seeking && !isYouTubeAd();
    const track = enabled ? overlayTrack() : emptyTrack;
    const shown = cueIndex(track, main?.currentTime);
    const cue = track.lines[shown];
    let status = '';
    if (enabled && subVideo.wantsStream && bgAsrOn) {
      const state = subVideo.streamStatus;
      if (state === 'offline' || state === 'error') status = state;
      else if (!track.lines.length) status = 'waiting';
    }
    if (cue !== translationCue) {
      translationCue = cue;
      const attempt = cue && translationAttempts.get(translationKey(cue));
      canRetryShownCue = !!attempt && attempt.retryAt <= Date.now();
    }
    // Resolves the video language before anything is painted; unknown: nothing is painted yet.
    const lang = enabled ? videoLang(subVideo) : null;
    // Finding the language may send the remembered Alt+T; a lost extension context stops the script midway.
    if (enabled && !subVideo) return;
    const set = enabled ? shownSet(subVideo) : null;
    if (enabled && lang && isEmptySet(set)) {
      // The language turned out to be one with nothing chosen: stop; after a hotkey, say what to do.
      const byKey = subVideo.byKey;
      syncSubtitles();
      if (byKey) flash('flash_choose_display');
      return;
    }
    // Russian speech with English author captions: those captions are the «Перевод», by video time, no model.
    const russian = enabled && russianAudio(subVideo);
    const authorTranslation = russian && subVideo.authorTranslation?.lines.length ? subVideo.authorTranslation : null;
    const awaitingAuthor = russian && subVideo.authorTranslation === undefined && Date.now() < subVideo.captionDeadline;
    const translating = enabled && set.trans && (!!authorTranslation || Date.now() >= translationPause.until);
    const byModel = translating && !authorTranslation && !awaitingAuthor;
    if (byModel) requestSentenceMode(subVideo);
    const mode = enabled && activeSentenceMode(subVideo);
    const notice = enabled && translationNotice;
    if (notice && !overlay) createOverlay();
    const translated = enabled && (notice ? overlayStrings?.t(notice.key, { gb: notice.gb }) :
      authorTranslation ? translating && (authorTranslation.lines[cueIndex(authorTranslation, main.currentTime)]?.text || '') :
      byModel && (mode ? sentenceTranslation(subVideo, mode) : cue && lineTranslation(track.lines, shown)));
    // The line keeps feeding translation and marks; it is only painted with «Оригинал».
    const visibleCue = set?.orig ? cue : undefined;
    const waitingForAuthor = enabled && subVideo.youtubeId && subVideo.author === undefined && Date.now() < subVideo.captionDeadline;
    const loadingKey = !enabled || status === 'offline' || status === 'error' ? ''
      : subVideo.wantsStream && !track.lines.length ? 'flash_starting_asr'
      : waitingForAuthor ? 'flash_loading_subs'
      : (byModel || awaitingAuthor) && set.trans && !notice && (cue || mode) && !translated ? 'flash_translating' : '';
    const flashed = flashText(loadingKey, !!(visibleCue || translated), !!notice || status === 'offline' || status === 'error');
    if (!visibleCue && !status && !translated && !flashed && (!main || !overlay || overlay.markDot.hidden)) {
      if (overlay) {
        overlay.host.hidden = true;
        overlay.flash.hidden = true;
      }
    } else {
      if (!overlay) createOverlay();
      const wasHidden = overlay.host.hidden;
      paintCue(visibleCue?.text, englishCue(track, visibleCue));
      if (overlay.flash.textContent !== flashed) overlay.flash.textContent = flashed;
      overlay.flash.hidden = !flashed;
      overlay.status.hidden = !status || (status === 'waiting' && !!translated);
      if (overlay.status.dataset.state !== status) {
        overlay.status.dataset.state = status;
        labelOverlay();
      }
      if (overlay.translated.textContent !== (translated || '')) overlay.translated.textContent = translated || '';
      overlay.translated.hidden = !translated;
      overlay.translated.toggleAttribute('data-sentence', !!mode && !notice);
      overlay.line.classList.toggle('with-translation', !!translated);
      overlay.host.hidden = false;
      if (wasHidden) positionOverlay();
    }
    if (enabled && !main.paused && !main.ended && !overlayFrame) {
      overlayFrame = requestAnimationFrame(() => {
        overlayFrame = 0;
        renderOverlay();
      });
    }
  }

  function clearOverlayForSeek() {
    translationNotice = null;
    translationCue = undefined;
    if (!overlay) return;
    paintCue(undefined);
    overlay.host.hidden = overlay.markDot.hidden;
  }

  const translationFrom = (line) => (line.lang === 'ru' ? 'ru' : 'en');
  const translationKey = (line) => translationFrom(line) + '|' + line.text;
  const hasSpeech = (line) => /\p{L}/u.test(line.text) && !/^\[[^\[\]]+\]$/u.test(line.text.trim());

  const TRANSLATE_AHEAD = 4;
  const TRANSLATION_RETRY_MS = 20_000;
  const TRANSCRIPT_TIMEOUT_MS = 25_000;
  const MAX_TRANSCRIPT_ATTEMPTS = 3;
  const MAX_SENTENCE_RETRIES = 2;

  function isCurrentSubtitleVideo(video) {
    return video === subVideo && (!video?.youtubeId || video.key === webVideoId(location.href));
  }

  function newSentenceMode() {
    return {
      requestId: null, lang: null, sentences: null, done: new Map(), retryAt: new Map(), busy: false,
      unsure: new Set(), failures: new Map(), failedSince: new Map(), // modelAnswers at a sentence's first failure
    };
  }

  function allowTranscriptRetry(video) {
    if (video?.sentenceMode?.sentences?.length === 0 && video.transcriptAttempts < MAX_TRANSCRIPT_ATTEMPTS) {
      video.retryTranscript = true;
    }
  }

  function requestSentenceMode(video) {
    if (!video.youtubeId) return;
    const previous = video.sentenceMode;
    if (video.author?.lines.length) {
      if (previous?.author === video.author) return;
      clearTimeout(previous?.transcriptTimer);
      const mode = video.sentenceMode = newSentenceMode();
      mode.author = video.author;
      mode.lang = 'en';
      mode.sentences = buildSentences(video.author.lines, { lang: mode.lang });
      return;
    }
    // Let the overlay's author caption request supply the transcript when possible.
    if (video.author === undefined && Date.now() < video.captionDeadline) return;
    if (document.hidden || (previous && !video.retryTranscript)) return;
    video.retryTranscript = false;
    const mode = video.sentenceMode = newSentenceMode();
    mode.requestId = video.source + ':' + ++video.transcriptAttempts;
    mode.transcriptTimer = setTimeout(() => {
      receiveSentenceTranscript({ videoId: video.youtubeId, requestId: mode.requestId, error: 'timeout' });
    }, TRANSCRIPT_TIMEOUT_MS);
    window.postMessage({
      __subtitleTutor: 'yt-translation-request', videoId: video.youtubeId, requestId: mode.requestId,
    }, '*');
  }

  function receiveSentenceTranscript({ videoId, requestId, lang, lines, error }) {
    const video = subVideo;
    const mode = video?.sentenceMode;
    if (!mode?.requestId || mode.sentences !== null || !isCurrentSubtitleVideo(video) ||
        videoId !== video.youtubeId || requestId !== mode.requestId) return;
    clearTimeout(mode.transcriptTimer);
    mode.sentences = [];
    if (!error && (lang === 'en' || lang === 'ru') && Array.isArray(lines)) {
      mode.lang = lang;
      mode.sentences = buildSentences(lines.filter((line) => line && typeof line === 'object'), { lang });
    }
    renderOverlay();
  }

  function activeSentenceMode(video) {
    const mode = video.sentenceMode;
    if (!mode?.sentences?.length) return null;
    if (video.author?.lines.length) return mode.author === video.author ? mode : null;
    return video.wantsStream && video.stream.lines.length && !mode.author && mode.lang === video.streamLang ? mode : null;
  }

  function clampSentenceText(text) {
    const limit = 600;
    if (text.length <= limit) return text;
    const prefix = text.slice(0, limit);
    if (/\s/u.test(text[limit])) return prefix.trimEnd();
    const boundary = prefix.search(/\s+\S*$/u);
    return boundary > 0 ? prefix.slice(0, boundary) : prefix.replace(/[\uD800-\uDBFF]$/u, '');
  }

  function sentenceTranslation(video, mode) {
    const { sentences, done, retryAt } = mode;
    const time = main.currentTime;
    if (!video.translating?.busy && !document.hidden) {
      const now = Date.now();
      const index = nextToTranslate(sentences, time, (i) => retryAt.has(i) ? retryAt.get(i) > now : done.has(i), 60);
      if (index >= 0) void fetchSentenceTranslation(video, mode, index);
    }
    return done.get(sentenceAt(sentences, time)) || '';
  }

  async function fetchSentenceTranslation(video, mode, index) {
    mode.busy = true;
    video.translating = mode;
    const first = !video.sentenceRequested;
    video.sentenceRequested = true;
    const generation = translationGeneration;
    const { sentences, done, lang, retryAt, unsure, failures } = mode;
    const textAt = (i) => clampSentenceText(sentences[i].text);
    const before = [];
    for (let i = Math.max(0, index - 2); i < index; i++) {
      const translation = done.get(i);
      if (translation && !unsure.has(i)) before.push({ text: textAt(i), translation });
    }
    const meta = ytMeta?.videoId === video.youtubeId ? ytMeta : null;
    const result = await chrome.runtime.sendMessage({
      type: 'cs:translate-sentence', text: textAt(index), from: lang, to: lang === 'ru' ? 'en' : 'ru',
      videoId: video.youtubeId, title: meta?.title, channel: meta?.channel, before,
      after: index + 1 < sentences.length ? [textAt(index + 1)] : [],
    }).catch(() => null);
    mode.busy = false;
    video.translating = null;
    if (generation === translationGeneration && isCurrentSubtitleVideo(video) && video.sentenceMode === mode) {
      if (typeof result?.translation === 'string') {
        // The model answers again: sentences that failed meanwhile are asked again at once.
        if (translationPause.streak > 0) {
          for (const i of failures.keys()) retryAt.delete(i);
          failures.clear();
          mode.failedSince.clear();
        }
        translationAnswered();
        const translation = result.translation.trim();
        if (translation || !done.get(index)) {
          done.set(index, translation);
          if (!result.unsure) unsure.delete(index);
        }
        retryAt.delete(index);
        failures.delete(index);
        mode.failedSince.delete(index);
        if (result.unsure) {
          if (!unsure.has(index)) retryAt.set(index, Date.now() + TRANSLATION_RETRY_MS);
          unsure.add(index);
        }
      } else if (result?.status === 400) {
        // The sentence itself is refused: a blank, for good.
        if (!done.get(index)) {
          done.set(index, '');
          unsure.delete(index);
        }
        retryAt.delete(index);
        failures.delete(index);
      } else {
        const failuresForSentence = (failures.get(index) || 0) + 1;
        const { failedSince } = mode;
        const exhausted = failuresForSentence > MAX_SENTENCE_RETRIES;
        // The first request of the page, a failure during a pause, or a sentence that kept failing while
        // nothing else was answered: the model, not the sentence. The page waits; the sentence stays open.
        if (translationPause.streak > 0 || (first && done.size === 0) ||
            (exhausted && failedSince.get(index) === modelAnswers)) {
          retryAt.delete(index);
          failures.delete(index);
          failedSince.delete(index);
          if (translationWanted() && activeSentenceMode(video) === mode) showTranslationFailure(result);
        } else if (exhausted) {
          // The model answers other sentences: only this one is left blank (a reset asks it again).
          if (!done.get(index)) {
            done.set(index, '');
            unsure.delete(index);
          }
          retryAt.delete(index);
          failures.delete(index);
          failedSince.delete(index);
        } else {
          if (!failedSince.has(index)) failedSince.set(index, modelAnswers);
          failures.set(index, failuresForSentence);
          retryAt.set(index, Date.now() + TRANSLATION_RETRY_MS);
        }
      }
    }
    renderOverlay();
  }

  function lineTranslation(lines, index) {
    const now = Date.now();
    const playing = !main.paused && !main.ended;
    for (let i = index; !subVideo.translating?.busy && i < lines.length && i <= index + TRANSLATE_AHEAD; i++) {
      if (!hasSpeech(lines[i])) continue;
      const key = translationKey(lines[i]);
      if (translations.has(key)) continue;
      const attempt = translationAttempts.get(key);
      if (attempt && (attempt.retryAt > now || (!playing && !(i === index && canRetryShownCue)))) continue;
      if (i === index) canRetryShownCue = false;
      void fetchTranslations(lines, i, now, playing);
      break;
    }
    const key = translationKey(lines[index]);
    return translations.get(key) || translationAttempts.get(key)?.text || '';
  }

  // Fetch one batch with nearby context, keeping the best answer through retries.
  async function fetchTranslations(lines, index, now, playing) {
    const generation = translationGeneration;
    const video = subVideo;
    video.translating = { busy: true };
    const from = translationFrom(lines[index]);
    let end = index + 1;
    while (end < lines.length && end <= index + TRANSLATE_AHEAD) {
      const line = lines[end];
      const attempt = translationAttempts.get(translationKey(line));
      if (hasSpeech(line) && (translationFrom(line) !== from || (attempt && (!playing || attempt.retryAt > now)))) break;
      end++;
    }
    const batch = lines.slice(index, end).filter(hasSpeech);
    const neighbours = (start, step) => {
      const edge = step < 0 ? batch[0].start : batch.at(-1).start;
      const context = [];
      for (let i = start; i >= 0 && i < lines.length && context.length < 2; i += step) {
        const distance = Math.abs(lines[i].start - edge);
        if (distance > 10) break;
        if (distance <= 10 && hasSpeech(lines[i])) context.push(lines[i].text);
      }
      return context;
    };
    const result = await chrome.runtime.sendMessage({
      type: 'cs:asr-translate', lines: batch.map((line) => line.text), from,
      before: neighbours(index - 1, -1).reverse(),
      after: neighbours(end, 1),
    }).catch(() => null);
    video.translating = null;
    if (generation !== translationGeneration || !isCurrentSubtitleVideo(video)) {
      renderOverlay();
      return;
    }
    if (Array.isArray(result?.lines)) {
      translationAnswered();
      const retryAt = Date.now() + TRANSLATION_RETRY_MS;
      const unsure = new Set(result.unsure);
      const answers = new Map();
      batch.forEach((line, i) => {
        const key = translationKey(line);
        const text = result.lines[i]?.trim() || '';
        const good = !!text && !unsure.has(i);
        if (!answers.has(key) || good || (text && !answers.get(key).text)) answers.set(key, { text, good });
      });
      for (const [key, { text, good }] of answers) {
        if (translations.has(key)) continue;
        if (good) {
          translations.set(key, text);
          translationAttempts.delete(key);
        } else {
          const previous = translationAttempts.get(key);
          const count = (previous?.count || 0) + 1;
          const best = text || previous?.text;
          const limit = best ? 2 : 3;
          translationAttempts.set(key, { count, text: best, retryAt: count < limit ? retryAt : Infinity });
        }
      }
      while (translations.size > 1000) translations.delete(translations.keys().next().value);
      while (translationAttempts.size > 1000) translationAttempts.delete(translationAttempts.keys().next().value);
    } else if (translationWanted() && !activeSentenceMode(video)) {
      showTranslationFailure(result);
    }
    renderOverlay();
  }

  // Pauses the translation on this page (the stored «Перевод» stays on) and retries by itself, waiting
  // longer after each failure in a row. Only the first failure of a row shows a notice.
  // Fresh answers of the model on this page; a sentence failing with no answer since its first failure
  // points at the model.
  let modelAnswers = 0;

  // Only a fresh answer of the model ends a row of failures (a cached translation says nothing).
  function translationAnswered() {
    modelAnswers++;
    translationPause.streak = 0;
    translationPause.reason = '';
  }

  function showTranslationFailure(result) {
    const streak = ++translationPause.streak;
    const wait = TRANSLATION_RETRY_MS * Math.min(8, 2 ** (streak - 1));
    const reason = result?.error === 'local_busy' ? 'busy' : result?.reason === 'low_memory' ? 'low_memory' : 'down';
    const gb = result?.freeRamGb ?? '?';
    translationPause.until = Date.now() + wait;
    translationPause.reason = reason;
    translationPause.gb = gb;
    clearTimeout(translationPause.timer);
    translationPause.timer = setTimeout(renderOverlay, wait + 20);
    if (streak > 1) return;
    const notice = translationNotice = { key: 'overlay_trans_' + reason, gb };
    setTimeout(() => {
      if (translationNotice !== notice) return;
      translationNotice = null;
      renderOverlay();
    }, 5000);
  }

  window.addEventListener('scroll', positionOverlay, true);
  window.addEventListener('resize', positionOverlay);
  document.addEventListener('fullscreenchange', positionOverlay);

  // ---------------- marks ----------------
  function markMetadata() {
    const url = location.href;
    const videoId = webVideoId(url);
    const id = isYouTube ? youtubeId(new URL(url)) : null;
    const meta = isYouTube && ytMetaPage === videoId && (!id || id === ytMeta?.videoId) ? ytMeta : null;
    return { videoId, url, title: meta?.title || document.title, channelId: meta?.channelId || '',
      channel: meta?.channel || '', lang: meta?.audioLang || document.documentElement.lang };
  }

  function videoMark() {
    const metadata = markMetadata();
    const t = main.currentTime;
    let track = subVideo?.key === metadata.videoId && !isYouTubeAd() ? overlayTrack() : emptyTrack;
    let source = track === subVideo?.author ? 'youtube' : 'asr';
    let lang = source === 'youtube' ? subVideo.authorLang : subVideo?.streamLang;
    if (!track.lines.length && !isYouTubeAd()) {
      const nativeTracks = [...main.textTracks].filter((item) => item.mode !== 'disabled' && item.cues?.length &&
        (item.kind === 'captions' || item.kind === 'subtitles'));
      const nativeTrack = nativeTracks.find((item) => item.mode === 'showing') || nativeTracks[0];
      if (nativeTrack) {
        track = makeTrack([...nativeTrack.cues].map((cue) => ({
          start: cue.startTime, end: cue.endTime, text: cleanCue(cue.text || ''),
        })));
        source = 'track';
        lang = nativeTrack.language;
      }
    }
    if (!track.lines.length && !isYouTubeAd()) {
      const text = domSubtitleText();
      if (text) return { ...metadata, kind: 'video', t, text, prev: '', next: '', source: 'dom' };
      if (subVideo?.key === metadata.videoId && subVideo.capture?.lines.length) {
        track = subVideo.capture;
        source = 'asr';
      }
    }
    let context = markNeighbours(track, t);
    // Capture lines already use video time. Only look back if recognition has not reached it yet.
    if (track === subVideo?.capture && !context.cue && !context.next && context.prev) {
      const recent = markNeighbours(track, Math.max(0, t - subVideo.captureLag));
      if (recent.cue) context = recent;
    }
    const { cue, prev, next } = context;
    return { ...metadata, kind: 'video', t, text: cue?.text || '', prev: prev?.text || '', next: next?.text || '',
      source: track.lines.length ? source : 'none', lang: cue?.lang || prev?.lang || next?.lang || lang || metadata.lang };
  }

  function hideMarkDot() {
    clearTimeout(markDotTimer);
    if (overlay) overlay.markDot.hidden = true;
  }

  function showMarkDot(video, url) {
    if (!video || video !== main || url !== location.href) return;
    if (!overlay) createOverlay();
    hideMarkDot();
    overlay.markDot.hidden = false;
    renderOverlay();
    markDotTimer = setTimeout(() => {
      hideMarkDot();
      renderOverlay();
    }, 1000);
  }

  function requestMarkLines(videoId, t, lateTextViaPlayer = false) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      // An existing overlay or translation read may include a player-assisted request.
      const timer = setTimeout(() => finish({ reason: 'timeout' }), 20_000);
      function finish(result) {
        clearTimeout(timer);
        window.removeEventListener('message', onReply);
        resolve(result);
      }
      function onReply(event) {
        const reply = event.data;
        if (event.source === window && reply?.__subtitleTutor === 'yt-mark-lines-result' &&
            reply.videoId === videoId && reply.requestId === requestId) finish(reply);
      }
      window.addEventListener('message', onReply);
      window.postMessage({ __subtitleTutor: 'yt-mark-lines', videoId, t, requestId,
        ...(lateTextViaPlayer ? { lateTextViaPlayer } : {}) }, '*');
    });
  }

  async function enrichVideoMark(mark, clientId, videoId) {
    const sameVideo = () => youtubeId(new URL(location.href)) === videoId && !isYouTubeAd();
    let reply = sameVideo() ? await requestMarkLines(videoId, mark.t) : { reason: 'changed' };
    if (reply?.canUsePlayer === true && sameVideo()) {
      const config = await chrome.runtime.sendMessage({ type: 'cs:mark-config' }).catch(() => null);
      if (config?.lateTextViaPlayer === true && sameVideo()) {
        reply = await requestMarkLines(videoId, mark.t, true);
      } else if (config?.lateTextViaPlayer === false && reply.reason === 'empty') {
        reply = { reason: 'flag_off' };
      }
    }
    const text = typeof reply?.cue === 'string' ? reply.cue.trim() : '';
    const lang = reply?.lang;
    const validLang = typeof lang === 'string' && /^[a-z]{2,8}(?:[-_][a-z0-9]{1,8})*$/i.test(lang) && lang.length <= 32;
    const reason = !sameVideo() ? 'changed' : text && !validLang ? 'wrong_lang' : reply?.reason || 'empty';
    const found = reason === 'ok' && text;
    send({ type: 'cs:mark-late-text', clientId, mark: mark.source, reason, source: found ? reply.source : 'none' });
    if (!found) return;
    let body;
    if (mark.source === 'none') {
      body = {
        text, prev: typeof reply.prev === 'string' ? reply.prev : '',
        next: typeof reply.next === 'string' ? reply.next : '', source: 'youtube-late', lang,
      };
    } else {
      if (!['manual', 'asr'].includes(reply.kind) || sameMarkLine({ ...mark, cue: mark.text }, reply)) return;
      body = { alt_text: text, alt_source: reply.kind === 'asr' ? 'youtube-asr' : 'youtube', lang };
    }
    await chrome.runtime.sendMessage({ type: 'cs:mark-patch', clientId, body });
  }

  async function makeMark(key, video) {
    if (!acceptMarkKey(key, performance.now())) return;
    const mark = videoMark();
    const youtubeVideoId = video && isYouTube && !isYouTubeAd() && ['none', 'asr'].includes(mark.source)
      ? youtubeId(new URL(mark.url)) : null;
    const response = await chrome.runtime.sendMessage({ type: 'cs:mark', body: mark });
    if (response?.ok) {
      showMarkDot(video, mark.url);
      if (response.clientId && youtubeVideoId) {
        void enrichVideoMark(mark, response.clientId, youtubeVideoId).catch(() => {});
      }
    }
    return response;
  }

  async function lookupOverlayWord(word) {
    if (!main || !overlay?.text) return;
    const video = main;
    const { text, ...mark } = videoMark();
    const targetLang = /^ru(?:-|$)/i.test(mark.lang) ? 'ru' : 'en';
    const context = overlay.text;
    const queued = await chrome.runtime.sendMessage({
      type: 'cs:mark', body: { ...mark, kind: 'word', term: word, text: context, lang: mark.lang || targetLang },
    }).catch(() => null);
    if (queued?.ok) showMarkDot(video, mark.url);
    const result = await chrome.runtime.sendMessage({ type: 'cs:dictionary', body: {
      ...mark, word, context, targetLang, nativeLang: targetLang === 'en' ? 'ru' : 'en', clientId: queued?.clientId,
    } }).catch(() => null);
    if (!queued?.ok && (result?.word || result?.meaning)) showMarkDot(video, mark.url);
    // The word is now a pool term: ask for the list again instead of waiting a minute.
    poolAskedAt = -Infinity;
    refreshPool();
  }

  // ---------------- hotkeys ----------------
  let pttDown = false;
  const MARK_KEYS = new Map([['ArrowRight', 'right'], ['KeyM', 'm'], ['Mark', undefined]]);
  const HOTKEYS = { KeyS: 'pause-listen', ArrowLeft: 'seek-back', KeyR: 'replay-line' };
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || !e.altKey || e.ctrlKey || e.metaKey) return;
      if ((e.code === 'ArrowRight' || e.code === 'KeyM') && !e.shiftKey && !editableFocus(e)) {
        // Use the same selection rule for the DOM hotkey and the Chrome command.
        if (!main && !e.repeat) pickMain();
        const reading = selectedReadingMark();
        if (reading) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void saveReadingMark(MARK_KEYS.get(e.code), reading).catch(() => {});
          return;
        }
        if (forwardOwnerKey(e.code, e.repeat)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const video = ownsSubtitleVideo() ? main : null;
        if (!video) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void makeMark(MARK_KEYS.get(e.code), video).catch(() => {});
        return;
      }
      if ((e.code === 'KeyC' || e.code === 'KeyT') && !e.shiftKey && !editableFocus(e) && routeSubtitleKey(e.code, e.repeat)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!panelActive()) return;
      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        if (!pttDown && !e.repeat) {
          pttDown = true;
          send({ type: 'cs:hotkey', key: 'ptt', phase: 'down' });
        }
        return;
      }
      const key = HOTKEYS[e.code];
      if (key) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) send({ type: 'cs:hotkey', key, phase: 'down' });
      }
    },
    true
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (pttDown && (e.code === 'Space' || e.key === 'Alt')) {
        pttDown = false;
        e.preventDefault();
        send({ type: 'cs:hotkey', key: 'ptt', phase: 'up' });
      }
    },
    true
  );
  window.addEventListener('blur', () => {
    if (pttDown) {
      pttDown = false;
      send({ type: 'cs:hotkey', key: 'ptt', phase: 'up' });
    }
  });

  // ---------------- YouTube metadata and transcript relay ----------------
  if (isYouTube) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data) return;
      if (e.data.__subtitleTutor === 'yt-meta' && typeof e.data.videoId === 'string') {
        ytMeta = e.data;
        ytMetaPage = webVideoId(location.href);
        // Russian audio known only now: an English author track taken before is the «Перевод» layer.
        if (subVideo?.author && isCurrentSubtitleVideo(subVideo) && russianAudio(subVideo)) {
          subVideo.authorTranslation = subVideo.author;
          subVideo.author = null;
          subVideo.lang = null;
        }
        watchTick();
        syncSubtitles();
      }
      if (e.data.__subtitleTutor === 'yt-transcript' && isTop && panelActive()) {
        const { videoId, lang, kind, lines, error } = e.data;
        send({ type: 'cs:yt', videoId, lang, kind, lines, error });
      }
      if (e.data.__subtitleTutor === 'yt-overlay-transcript' && subVideo && isCurrentSubtitleVideo(subVideo) &&
          e.data.videoId === subVideo.youtubeId && e.data.requestId === subVideo.captionRequest) {
        const { lang, kind, lines } = e.data;
        const english = /^en(?:-|$)/i.test(lang) && kind !== 'asr' && Array.isArray(lines) && lines.length
          ? makeTrack(lines) : null;
        if (russianAudio(subVideo)) {
          subVideo.author = null;
          subVideo.authorTranslation = english;
        } else {
          subVideo.author = english;
          subVideo.authorLang = lang;
        }
        syncSubtitles();
      }
      if (e.data.__subtitleTutor === 'yt-translation-transcript') {
        receiveSentenceTranscript(e.data);
      }
    });
    window.postMessage({ __subtitleTutor: 'yt-meta-request' }, '*');
  }

  // ---------------- buffered audio of the player (mse_tap.js -> background port) ----------------
  const b64 = (buf) => {
    const u8 = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__stMse !== 'frag' || !bgAsrOn || !asrPort) return;
    const f = e.data;
    // only the main video's buffer, not an ad player's
    if (!main || isYouTubeAd() || (f.src && main.currentSrc !== f.src)) return;
    if (!(f.data instanceof ArrayBuffer) || (f.init && !(f.init instanceof ArrayBuffer))) return;
    portSend({ type: 'cs:mse', sb: f.id, mime: f.mime, start: f.start, end: f.end, init: f.init ? b64(f.init) : null, data: b64(f.data) });
  });

  // ---------------- diagnostics heartbeat (top frame, once a minute; see server/diag.js) ----------------
  // performance.memory is the page's JS heap only (Chrome refreshes it coarsely); media buffers are not in it.
  const DIAG_MS = 60_000;
  let diagAt = 0;
  let mseStats = null;
  window.addEventListener('message', (e) => {
    if (e.source === window && e.data && e.data.__stMse === 'stats-r') mseStats = e.data;
  });
  function diagTick() {
    if (!isTop || Date.now() - diagAt < DIAG_MS || (!isYouTube && !videos.length)) return;
    diagAt = Date.now();
    const MB = 1024 * 1024;
    const mem = performance.memory;
    let aheadSec;
    try {
      const b = main && main.buffered;
      for (let i = 0; b && i < b.length; i++) if (b.start(i) <= main.currentTime && b.end(i) >= main.currentTime) aheadSec = b.end(i) - main.currentTime;
    } catch {}
    send({ type: 'cs:diag', body: {
      source: 'tab', host: location.hostname, videoId: (isYouTube && youtubeId(new URL(location.href))) || undefined,
      hidden: document.hidden, focused: document.hasFocus(), playing: !!(main && !main.paused && !main.ended),
      heapMb: mem ? mem.usedJSHeapSize / MB : undefined, heapTotalMb: mem ? mem.totalJSHeapSize / MB : undefined,
      heapLimitMb: mem ? mem.jsHeapSizeLimit / MB : undefined, videos: videos.length, translations: translations.size,
      asr: bgAsrOn, overlay: !!overlay, aheadSec, mseKb: mseStats ? mseStats.keptBytes / 1024 : undefined,
      splitKb: mseStats ? mseStats.splitBytes / 1024 : undefined, uptimeMin: performance.now() / 60000,
    } });
    window.postMessage({ __stMse: 'stats' }, '*'); // the answer goes out with the next heartbeat
  }

  // ---------------- SPA navigation (top frame) ----------------
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sampleAndFlushWatch();
    else if (subVideo?.enabled) renderOverlay();
    // a tab opened in the background starts by the video language when shown
    if (!document.hidden && subVideo && !subVideo.enabled) syncSubtitles();
    readingTick();
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(reportTimer);
    clearTimeout(videoScanTimer);
    videoObserver.disconnect();
    sampleAndFlushWatch();
    readingTick(performance.now(), true);
    lastReadingActivity = -Infinity;
    watchSession = null;
    watchGrantedAt = -Infinity;
    subtitleGrantedAt = -Infinity;
    portSend({ type: 'cs:asr-leave' });
    closeSubtitlePort();
    clearTimeout(subVideo?.sentenceMode?.transcriptTimer);
    subVideo = null;
    hideMarkDot();
    clearOverlayForSeek();
    if (watchAdvertised) {
      send({ type: 'cs:frame-candidate', score: 0, subtitleScore: 0 });
      watchAdvertised = false;
    }
  });
  let lastUrl = location.href;
  function reportTick() {
    clearTimeout(reportTimer);
    reportTimer = null;
    if (!alive()) return stop();
    const nowMs = performance.now();
    for (const pending of pendingWatch.values()) {
      if (nowMs >= pending.retryAt) void deliverWatch(pending, nowMs);
    }
    if (isTop && location.href !== lastUrl) {
      lastUrl = location.href;
      sentTracks.clear();
      lastDomText = '';
      if (panelActive()) send({ type: 'cs:nav', url: location.href });
    }
    const score = pickMain();
    updateFrameOwners(score, nowMs);
    watchTick(nowMs);
    readingTick(nowMs);
    syncSubtitles();
    reportSubtitleTime();
    report(score);
    diagTick();
    // Safety: never leave the video ducked if the panel disappeared.
    if (!panelActive() && duckedFrom != null) unduck();
    reportTimer = setTimeout(reportTick, main ? 1000 : VIDEO_SCAN_MS);
  }

  function startReporting() {
    lastVideoScan = -Infinity;
    videoObserver.observe(document, { childList: true, subtree: true });
    reportTick();
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) startReporting();
  });
  // ---------------- reading time and selection marks ----------------
  const { languageTag, detectLanguage } = globalThis.ST_LangDetect;
  const { readingSentence } = globalThis.ST_ReadingSentence;
  const READING_IDLE_MS = 60_000;
  let lastReadingActivity = -Infinity;
  let readingSession = null;
  let readingLanguageSample;

  // Up to 5000 chars of visible-text nodes; cheaper than body.innerText (no layout).
  function pageTextSample(limit = 5000) {
    const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA']);
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => skip.has(node.parentElement?.tagName) || !node.data.trim()
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    let sample = '';
    while (sample.length < limit && walker.nextNode()) sample += walker.currentNode.data.trim() + ' ';
    return sample.slice(0, limit);
  }

  // Page language for reading time: a declared tag must not contradict mostly Cyrillic text.
  function readingLanguage() {
    const url = location.href;
    const now = performance.now();
    // Cached per URL; resampled only while the page still looks unloaded (short sample).
    if (readingLanguageSample?.url !== url ||
        (readingLanguageSample.short && now >= readingLanguageSample.nextSample)) {
      const sample = pageTextSample();
      readingLanguageSample = {
        url, detected: detectLanguage(sample), short: sample.length < 1000, nextSample: now + WATCH_PERIOD_MS,
      };
    }
    const declared = languageTag(document.documentElement.lang);
    const { detected } = readingLanguageSample;
    if (!declared || detected === 'ru') return detected;
    return declared;
  }

  // Mark language comes from the selected text itself: on YouTube <html lang> is the UI language.
  function selectionLanguage(sentence, blockText, element) {
    for (const sample of [sentence, blockText.slice(0, 5000)]) {
      const detected = detectLanguage(sample);
      if (detected !== 'unknown') return detected;
    }
    const tagged = element?.closest('[lang]');
    return tagged && tagged !== document.documentElement ? languageTag(tagged.getAttribute('lang')) || 'unknown' : 'unknown';
  }

  function readingVideoId(now = performance.now()) {
    if (isYouTube && youtubeId(new URL(location.href))) return webVideoId(location.href);
    const frame = watchFrames.get(subtitleOwner?.frameId);
    if (frame?.url && now - frame.seen <= FRAME_LEASE_MS) return webVideoId(frame.url);
    return main?.isConnected ? webVideoId(location.href) : '';
  }

  function flushReading(nowMs) {
    if (!readingSession) return;
    const { item, seconds, startedAt, endedAt } = readingSession;
    queueWatch(item, seconds, startedAt, endedAt, nowMs);
    readingSession.startedAt = endedAt;
    readingSession.seconds = 0;
    readingSession.lastFlush = nowMs;
  }

  function readingTick(nowMs = performance.now(), suspend = false) {
    if (!isTop) return;
    const date = new Date();
    const now = date.getTime();
    const idleAt = lastReadingActivity + READING_IDLE_MS;
    if (readingSession) {
      const endMs = Math.min(nowMs, idleAt);
      if (endMs > readingSession.sampledMs) {
        readingSession.seconds += (endMs - readingSession.sampledMs) / 1000;
        readingSession.endedAt = now - (nowMs - endMs);
      }
    }
    if (suspend || document.hidden || !document.hasFocus() || nowMs >= idleAt ||
        main || subtitleOwner || readingVideoId(nowMs) || readingLanguage() !== 'en') {
      flushReading(nowMs);
      readingSession = null;
      return;
    }

    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const url = location.href;
    if (readingSession && (readingSession.url !== url || readingSession.item.day !== day)) {
      flushReading(nowMs);
      readingSession = null;
    }
    const site = location.hostname;
    readingSession ??= {
      url, item: { kind: 'reading', site, channelId: site, channel: site, title: document.title, lang: 'en', day },
      seconds: 0, startedAt: now, endedAt: now, lastFlush: nowMs,
    };
    readingSession.sampledMs = nowMs;
    if (nowMs - readingSession.lastFlush >= WATCH_PERIOD_MS) flushReading(nowMs);
  }

  function recordReadingActivity(event) {
    if (!event.isTrusted) return;
    const nowMs = performance.now();
    const wasIdle = nowMs - lastReadingActivity >= READING_IDLE_MS;
    if (wasIdle && readingSession) readingTick(nowMs, true);
    lastReadingActivity = nowMs;
    if (wasIdle) readingTick(nowMs);
  }

  if (isTop) {
    for (const event of ['scroll', 'mousemove', 'keydown']) {
      window.addEventListener(event, recordReadingActivity, { capture: true, passive: true });
    }
    window.addEventListener('focus', () => readingTick());
    window.addEventListener('blur', () => readingTick(performance.now(), true));
  }

  function selectionInPlayer(range) {
    if (overlay && range.intersectsNode(overlay.host)) return true;
    const player = main?.closest('#movie_player, .html5-video-player, .video-js, .jwplayer, .plyr, .shaka-video-container') ||
      (isYouTube && document.getElementById('movie_player'));
    if (player && range.intersectsNode(player)) return true;
    if (!main) return false;
    if (range.intersectsNode(main)) return true;
    // Generic custom players can display text and controls over the video.
    const video = main.getBoundingClientRect();
    return [...range.getClientRects()].some((rect) =>
      rect.width > 0 && rect.height > 0 && rect.left < video.right && rect.right > video.left &&
      rect.top < video.bottom && rect.bottom > video.top);
  }

  // A stale selection (scrolled away or behind a fullscreen player) must not replace a video mark.
  function selectionVisible(range) {
    if (document.fullscreenElement) return false;
    return [...range.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0 &&
      rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth);
  }

  // Any frame may hold a reading selection, e.g. a comment widget or live chat without a video.
  function selectedReadingMark() {
    if (!isTop && main && !ownsSubtitleVideo()) return null;
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const term = selection.toString().trim().slice(0, 80);
    if (!term) return null;
    const range = selection.getRangeAt(0);
    if (selectionInPlayer(range) || !selectionVisible(range)) return null;
    const startNode = range.startContainer;
    const elementOf = (node) => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const startElement = elementOf(startNode);

    // Keep context within the paragraph or comment block (the common one for multi-block selections).
    let block = elementOf(range.commonAncestorContainer);
    while (block?.parentElement && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
    const context = range.cloneRange();
    if (block) context.selectNodeContents(block);
    const text = context.toString();
    context.setEnd(startNode, range.startOffset);
    const start = context.toString().length;
    const sentence = readingSentence(text, start, Math.min(text.length, start + range.toString().length)) || term;
    const lang = selectionLanguage(sentence, text, startElement);
    const videoId = readingVideoId();
    return {
      kind: 'reading', term, text: sentence, url: location.href, title: document.title, lang, source: 'selection',
      ...(videoId ? { videoId } : {}),
    };
  }

  function saveReadingMark(key, body) {
    if (!acceptMarkKey(key, performance.now())) return Promise.resolve(null);
    return chrome.runtime.sendMessage({ type: 'cs:mark', body });
  }

  startReporting();
})();
