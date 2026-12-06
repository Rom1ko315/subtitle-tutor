// Content script (all frames): finds the main <video>, controls it, reports its state and subtitles
// (textTracks / DOM subtitle elements) to the side panel, and catches hotkeys.
// It talks only while the side panel is open (panel heartbeat), so pages are untouched otherwise.
(() => {
  if (window.__subtitleTutorCS) return;
  window.__subtitleTutorCS = true;

  const isTop = window === window.top;
  let panelSeenAt = 0;          // last heartbeat from the side panel
  let main = null;              // main video of this frame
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

  function send(msg) {
    if (!alive()) return stop();
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      stop();
    }
  }

  function stop() {
    clearInterval(reportTimer);
    domObserver && domObserver.disconnect();
  }

  // ---------------- video discovery ----------------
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
    let best = null;
    let bestScore = 0;
    for (const v of allVideos()) {
      const s = score(v);
      if (s > bestScore) {
        best = v;
        bestScore = s;
      }
    }
    if (best !== main) {
      if (main) detach(main);
      main = best;
      if (main) attach(main);
    }
    return bestScore;
  }

  const handlers = {
    timeupdate: () => {
      if (!main.seeking) lastTime = main.currentTime;
    },
    seeking: () => {
      const byUs = Date.now() < ourSeekUntil;
      send({ type: 'cs:event', event: 'seek', from: lastTime, to: main.currentTime, byUs, state: state(), isTop });
      lastTime = main.currentTime;
    },
    play: () => send({ type: 'cs:event', event: 'play', state: state(), isTop }),
    pause: () => send({ type: 'cs:event', event: 'pause', byUs: Date.now() < ourPauseUntil, state: state(), isTop }),
    ratechange: () => send({ type: 'cs:event', event: 'ratechange', state: state(), isTop }),
    ended: () => send({ type: 'cs:event', event: 'ended', state: state(), isTop }),
    waiting: () => send({ type: 'cs:event', event: 'waiting', state: state(), isTop }),
    playing: () => send({ type: 'cs:event', event: 'playing', state: state(), isTop }),
    seeked: () => send({ type: 'cs:event', event: 'seeked', state: state(), isTop }),
    loadedmetadata: () => {
      sentTracks.clear();
      scanTracks();
    },
  };

  function attach(v) {
    for (const [ev, fn] of Object.entries(handlers)) v.addEventListener(ev, fn);
    v.textTracks && v.textTracks.addEventListener('addtrack', scanTracks);
    lastTime = v.currentTime;
    sentTracks.clear();
    scanTracks();
    observeDomSubs();
  }
  function detach(v) {
    for (const [ev, fn] of Object.entries(handlers)) v.removeEventListener(ev, fn);
    v.textTracks && v.textTracks.removeEventListener('addtrack', scanTracks);
  }

  function report() {
    if (!panelActive() || !alive()) return;
    const s = pickMain();
    if (main) {
      send({ type: 'cs:video', isTop, frameUrl: location.href, score: s, state: state() });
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
  function domSubtitleText() {
    if (!main) return '';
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
    if (msg.type === 'panel:mse') {
      window.postMessage({ __stMse: msg.on ? 'on' : 'off' }, '*');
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

  // ---------------- hotkeys (only while the panel is open) ----------------
  let pttDown = false;
  const HOTKEYS = { KeyS: 'pause-listen', ArrowLeft: 'seek-back', ArrowRight: 'seek-forward', KeyR: 'replay-line' };
  window.addEventListener(
    'keydown',
    (e) => {
      if (!panelActive() || !e.altKey || e.ctrlKey || e.metaKey) return;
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

  // ---------------- YouTube transcript relay (MAIN world -> extension) ----------------
  if (isTop && /(^|\.)youtube\.com$/.test(location.hostname)) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.__subtitleTutor !== 'yt-transcript') return;
      if (!panelActive()) return;
      const { videoId, lang, kind, lines, error } = e.data;
      send({ type: 'cs:yt', videoId, lang, kind, lines, error });
    });
  }

  // ---------------- buffered audio of the player (mse_tap.js, MAIN world -> side panel) ----------------
  const b64 = (buf) => {
    const u8 = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__stMse !== 'frag' || !panelActive()) return;
    const f = e.data;
    // only the main video's buffer, not an ad player's
    if (!main || (f.src && main.currentSrc !== f.src)) return;
    send({ type: 'cs:mse', sb: f.id, mime: f.mime, start: f.start, end: f.end, init: f.init ? b64(f.init) : null, data: b64(f.data) });
  });

  // ---------------- SPA navigation (top frame) ----------------
  let lastUrl = location.href;
  reportTimer = setInterval(() => {
    if (isTop && location.href !== lastUrl) {
      lastUrl = location.href;
      sentTracks.clear();
      lastDomText = '';
      if (panelActive()) send({ type: 'cs:nav', url: location.href });
    }
    report();
    // Safety: never leave the video ducked if the panel disappeared.
    if (!panelActive() && duckedFrom != null) unduck();
  }, 1000);
})();
