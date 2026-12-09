// YouTube, MAIN world: full transcript with timestamps.
// 1) captionTracks from the player response -> fetch baseUrl&fmt=json3;
// 2) if YouTube demands a PO token (empty response), make the player load captions itself and
//    capture its own /api/timedtext response (fetch/XHR hook).
// Results are posted to the isolated content script with window.postMessage.
(() => {
  if (window.__subtitleTutorYT) return;
  window.__subtitleTutorYT = true;

  const { audioLanguage } = globalThis.ST_YtLang;
  const { createCueTrack, markTranscriptContext } = globalThis.ST_Cues;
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
    if (attempt < 20 && (!matchesUrl || !channelId || !micro?.category || !activeResponse?.videoDetails?.videoId || !audioLang(pr))) {
      metaTimer = setTimeout(() => publishMeta(attempt + 1), 500);
    }
  }

  const captionLanguage = (track) => track?.languageCode?.split(/[-_]/)[0].toLowerCase();

  function chooseTrack(tracks, audio) {
    const lang = captionLanguage;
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

  const isEnglishCaption = (track) => /^en(?:-|$)/i.test(track.languageCode || '');
  const trackKey = (videoId, track) => JSON.stringify([videoId, track.languageCode, track.kind, track.vssId]);
  const MARK_DIRECT_COOLDOWN_MS = 60_000;

  async function fetchTrack(track) {
    const signal = AbortSignal.timeout(6000);
    const failed = (reason) => ({ lines: [], reason, retryAt: Date.now() + MARK_DIRECT_COOLDOWN_MS });
    try {
      const { baseUrl } = track;
      const url = /[?&]fmt=/.test(baseUrl) ? baseUrl : baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'fmt=json3';
      const r = await origFetch(url, { credentials: 'include', signal });
      const lines = r.ok === false ? [] : parseAny(await r.text());
      return lines.length ? { lines, reason: 'ok' } : failed('empty');
    } catch (error) {
      return failed(signal.aborted || error?.name === 'TimeoutError' ? 'timeout' : 'empty');
    }
  }

  // ---------------- borrowing the player's caption track ----------------
  // Setting a track while the video plays makes YouTube store "captions on" for every later video
  // (both keys below), and unloadModule does not undo it. So while the track is ours its caption
  // windows are hidden, the stored keys are put back byte for byte, and the captions end up off
  // unless the owner turned them on himself in this tab. The player's previous state is not trusted:
  // it may be a trace of our own earlier toggle.
  const CAPTION_KEYS = ['yt-player-caption-persistence', 'yt-player-caption-sticky-language'];
  const [CAPTION_PERSISTENCE] = CAPTION_KEYS;
  const STORAGE_AREAS = ['localStorage', 'sessionStorage'];
  const CAPTION_LOCK = 'subtitle-tutor-player-captions';
  const PLAYER_TIMEOUT_MS = 8000;
  const PLAYER_COOLDOWN_MS = 60_000;
  const HIDE_FAILSAFE_MS = 10_000;
  const VSS_RETRY_MS = 3000;
  const HIDE_CAPTIONS_CSS = '#movie_player .ytp-caption-window-container, #movie_player .caption-window ' +
    '{ display: none !important; }';
  let captionBaseline = null; // raw strings of CAPTION_KEYS before our first toggle, null = absent
  let ownerCaptionsOn = false; // the owner turned CC on himself in this tab
  let ownerTouchedCaptions = false;
  let borrowing = null; // { ownerPressed } while the player's track is ours
  let hideStyle = null;
  let hideTimer;
  let cleanupReported = false;
  let traceWatchStopped = false;
  const playerReads = new Map(); // trackKey -> { promise } or { retryAt, reason }

  function storageArea(name) {
    try {
      return window[name] || null;
    } catch {
      return null;
    }
  }

  function readCaptionKeys() {
    const keys = {};
    for (const name of STORAGE_AREAS) {
      const area = storageArea(name);
      keys[name] = {};
      for (const key of CAPTION_KEYS) {
        try {
          keys[name][key] = area ? area.getItem(key) : null;
        } catch {
          keys[name][key] = null;
        }
      }
    }
    return keys;
  }

  function writeCaptionKey(area, key, raw) {
    try {
      if (!area || area.getItem(key) === raw) return;
      if (raw === null) area.removeItem(key);
      else area.setItem(key, raw);
    } catch {}
  }

  function restoreCaptionKeys() {
    if (!captionBaseline) return;
    for (const name of STORAGE_AREAS) {
      for (const key of CAPTION_KEYS) writeCaptionKey(storageArea(name), key, captionBaseline[name][key]);
    }
  }

  function storedOn(raw) {
    try {
      const data = JSON.parse(raw)?.data;
      return data === true || data === 'true';
    } catch {
      return false;
    }
  }

  // Other tabs borrow the track too: one tab at a time, so a baseline is never read mid-borrow.
  function withCaptionLock(task) {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) {
      return locks.request(CAPTION_LOCK, { signal: AbortSignal.timeout(15_000) }, task);
    }
    return Promise.resolve().then(task);
  }

  function hidePlayerCaptions() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(showPlayerCaptions, HIDE_FAILSAFE_MS);
    if (hideStyle) return;
    try {
      hideStyle = document.createElement('style');
      hideStyle.textContent = HIDE_CAPTIONS_CSS;
      (document.head || document.documentElement).append(hideStyle);
    } catch {
      hideStyle = null;
    }
  }

  function showPlayerCaptions() {
    clearTimeout(hideTimer);
    try {
      hideStyle?.remove();
    } catch {}
    hideStyle = null;
  }

  function captionButton() {
    try {
      return document.querySelector('#movie_player .ytp-subtitles-button');
    } catch {
      return null;
    }
  }

  function playerCaptionsOn(p) {
    const pressed = captionButton()?.getAttribute?.('aria-pressed');
    if (pressed === 'true' || pressed === 'false') return pressed === 'true';
    try {
      return !!p?.getOption?.('captions', 'track')?.languageCode;
    } catch {
      return false;
    }
  }

  function turnPlayerCaptionsOff(p) {
    try {
      p?.setOption?.('captions', 'track', {});
    } catch {}
    try {
      p?.unloadModule?.('captions');
    } catch {}
  }

  function trackOption(track) {
    const option = { languageCode: track.languageCode };
    if (track.kind) option.kind = track.kind;
    if (typeof track.vssId === 'string' && track.vssId) option.vssId = track.vssId;
    if (typeof track.name === 'string' && track.name) option.name = track.name;
    return option;
  }

  function reportCleanupDone() {
    if (cleanupReported) return;
    cleanupReported = true;
    window.postMessage({ __subtitleTutor: 'yt-cc-cleanup-done' }, '*');
  }

  function clearPlayerCooldowns() {
    for (const [key, entry] of playerReads) if (!entry.promise) playerReads.delete(key);
  }

  function ownerActed() {
    ownerTouchedCaptions = true;
    reportCleanupDone();
    clearPlayerCooldowns();
  }

  // A trusted CC press: the stored setting is the owner's from now on.
  function onOwnerCaptionToggle() {
    ownerActed();
    const state = borrowing;
    if (state) {
      // He cannot see the hidden captions, so the press means "I want captions". End the read once
      // YouTube has handled the press.
      setTimeout(() => state.end('pressed'), 0);
      return;
    }
    const settle = () => {
      if (borrowing) return;
      ownerCaptionsOn = playerCaptionsOn(player());
      captionBaseline = readCaptionKeys();
    };
    setTimeout(settle, 0);
    setTimeout(settle, 500);
  }

  // A click in the player's settings menu: a changed key means the owner chose a track or "Off" there.
  function storedData(raw) {
    try {
      return JSON.parse(raw)?.data;
    } catch {}
  }

  const baseLanguage = (code) => String(code || '').split(/[-_]/)[0].toLowerCase();

  // During our read the player may store "on" for our track a little late. Only a changed key that
  // says "off", or a language other than ours, is the owner's own choice.
  function ownersMenuChoice(before, after, lang) {
    const [persistence, sticky] = CAPTION_KEYS;
    return STORAGE_AREAS.some((name) => {
      const [was, now] = [before[name], after[name]];
      return (now[persistence] !== was[persistence] && now[persistence] !== null && !storedOn(now[persistence])) ||
        (now[sticky] !== was[sticky] && now[sticky] !== null && baseLanguage(storedData(now[sticky])) !== baseLanguage(lang));
    });
  }

  function watchMenuChoice() {
    const before = readCaptionKeys();
    const state = borrowing;
    let handled = false;
    const check = () => {
      const after = readCaptionKeys();
      if (handled || JSON.stringify(after) === JSON.stringify(before)) return;
      if (state && !ownersMenuChoice(before, after, state.lang)) return;
      handled = true;
      ownerActed();
      if (state && borrowing === state) return state.end('chose');
      if (borrowing) return;
      ownerCaptionsOn = playerCaptionsOn(player());
      captionBaseline = readCaptionKeys();
    };
    setTimeout(check, 0);
    setTimeout(check, 500);
  }

  function editableTarget(event) {
    const path = event.composedPath?.() || [event.target];
    return path.some((el) => el?.isContentEditable || el?.matches?.('input, textarea, select, [role="textbox"]'));
  }

  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (e.target?.closest?.('.ytp-subtitles-button')) onOwnerCaptionToggle();
    else if (e.target?.closest?.('#movie_player .ytp-settings-menu, #movie_player .ytp-panel')) watchMenuChoice();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.code === 'KeyC' || e.key === 'c') && player() && !editableTarget(e)) onOwnerCaptionToggle();
  }, true);

  // Another tab changed the stored setting (the owner, or YouTube there): take it as the baseline.
  const otherTabKeys = new Map();
  let otherTabTimer;
  window.addEventListener('storage', (e) => {
    if (!CAPTION_KEYS.includes(e.key) || e.storageArea !== storageArea('localStorage')) return;
    traceWatchStopped = true; // the setting now comes from another tab: the trace cleanup must not touch it
    otherTabKeys.set(e.key, e.newValue);
    clearTimeout(otherTabTimer);
    otherTabTimer = setTimeout(() => {
      withCaptionLock(() => {
        const local = storageArea('localStorage');
        for (const [key, raw] of otherTabKeys) {
          if (captionBaseline) captionBaseline.localStorage[key] = raw;
          if (captionBaseline && !borrowing) writeCaptionKey(local, key, raw);
        }
        otherTabKeys.clear();
      }).catch(() => {});
    }, 500);
  });

  function adShowing(p = player()) {
    try {
      return !!(p?.classList?.contains('ad-showing') || p?.classList?.contains('ad-interrupting'));
    } catch {
      return false;
    }
  }

  function videoStarted(p) {
    try {
      return !adShowing(p) && p?.getCurrentTime?.() > 0;
    } catch {
      return false;
    }
  }

  // One-time cleanup of the trace left by earlier versions (asked by yt_flags.js until it is done).
  let cleanupStarted = false;
  function cleanupCaptionTrace() {
    if (cleanupStarted) return;
    cleanupStarted = true;
    withCaptionLock(() => {
      if (ownerTouchedCaptions) return;
      const keys = captionBaseline || readCaptionKeys();
      let found = false;
      for (const name of STORAGE_AREAS) {
        if (storedOn(keys[name][CAPTION_PERSISTENCE])) {
          keys[name][CAPTION_PERSISTENCE] = null;
          found = true;
        }
      }
      if (!found) return;
      captionBaseline = keys;
      if (!borrowing) restoreCaptionKeys();
      turnTraceCaptionsOff();
    }).catch(() => {}).finally(reportCleanupDone);
  }

  // The trace may already have switched this video's captions on, or may still do so while it loads
  // (ads first): keep watching until the video itself has played for a moment, at most 5 minutes.
  function turnTraceCaptionsOff(checks = 600, afterStart = 4) {
    if (traceWatchStopped || ownerCaptionsOn || ownerTouchedCaptions) return;
    const p = player();
    if (!borrowing && p?.setOption && playerCaptionsOn(p)) {
      turnPlayerCaptionsOff(p);
      restoreCaptionKeys();
    }
    const left = videoStarted(p) ? afterStart - 1 : afterStart;
    if (checks > 1 && left > 0) setTimeout(() => turnTraceCaptionsOff(checks - 1, left), 500);
  }

  // A track is toggled at most once per video: lines are kept, failures cool down for a minute.
  function fetchThroughPlayer(videoId, track, canUseTrack = () => true) {
    const key = trackKey(videoId, track);
    const known = playerReads.get(key);
    if (known?.promise) return known.promise;
    if (known && known.retryAt > Date.now()) return Promise.resolve({ lines: [], reason: known.reason });
    const entry = {};
    entry.promise = borrowPlayerTrack(videoId, track, canUseTrack).then(({ lines, reason, toggled, noCooldown }) => {
      if (!lines.length) {
        delete entry.promise;
        if (toggled && !noCooldown) Object.assign(entry, { retryAt: Date.now() + PLAYER_COOLDOWN_MS, reason });
        else if (playerReads.get(key) === entry) playerReads.delete(key);
      }
      return { lines, reason };
    });
    playerReads.delete(key);
    playerReads.set(key, entry);
    while (playerReads.size > 8) playerReads.delete(playerReads.keys().next().value);
    return entry.promise;
  }

  // An ad owns the player: borrow after it (checked every 0.5 s, at most 2 minutes).
  function waitForAd(videoId) {
    return new Promise((resolve) => {
      let checks = 0;
      (function check() {
        if (!adShowing() || currentVideoId() !== videoId || ++checks > 240) return resolve();
        setTimeout(check, 500);
      })();
    });
  }

  // Serialize player-assisted requests so the panel and overlay cannot switch each other's track.
  function borrowPlayerTrack(videoId, track, canUseTrack) {
    const run = playerRequests.then(() => waitForAd(videoId)).then(() => new Promise((resolve) => {
      withCaptionLock(() => new Promise((release) => {
        const p = player();
        if (playerResponse()?.videoDetails?.videoId !== videoId || !canUseTrack() || !p?.setOption || adShowing(p)) {
          resolve({ lines: [], reason: 'empty' });
          return release();
        }
        captionBaseline ??= readCaptionKeys();
        // Trust the owner flag only while his captions are really on: he may have switched them off in a
        // way we did not see, and then the stored setting is his newer one.
        const wasOn = playerCaptionsOn(p);
        if (ownerCaptionsOn && !wasOn) {
          ownerCaptionsOn = false;
          captionBaseline = readCaptionKeys();
        }
        let ownerTrack = null;
        if (ownerCaptionsOn) {
          try {
            ownerTrack = p.getOption?.('captions', 'track');
          } catch {}
        }
        let option = trackOption(track);
        let done = false;
        const state = { lang: option.languageCode, end: (owner) => finish([], 'empty', owner) };
        borrowing = state;
        hidePlayerCaptions();
        const timer = setTimeout(() => finish([], 'timeout'), PLAYER_TIMEOUT_MS);
        // A track the player cannot match by vssId stays silent: try once more without it.
        const plainTimer = option.vssId && setTimeout(() => {
          if (done) return;
          const { vssId, ...plain } = option;
          option = plain;
          try {
            p.setOption('captions', 'track', option);
          } catch {}
          restoreCaptionKeys();
        }, VSS_RETRY_MS);
        // owner: 'pressed' (CC or c during the read: he wants captions), 'chose' (menu: leave his choice)
        function finish(lines, reason = 'ok', owner = null) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          clearTimeout(plainTimer);
          if (waiting === request) waiting = null;
          if (borrowing === state) borrowing = null;
          const sameVideo = playerResponse()?.videoDetails?.videoId === videoId;
          const current = player() || p;
          if (owner === 'chose') {
            ownerCaptionsOn = playerCaptionsOn(current);
            captionBaseline = readCaptionKeys();
          } else {
            restoreCaptionKeys();
            if (owner === 'pressed') ownerCaptionsOn = true;
            else if (!wasOn) ownerCaptionsOn = false;
            if (!ownerCaptionsOn) {
              turnPlayerCaptionsOff(current);
            } else if (sameVideo) {
              try {
                current.setOption('captions', 'track', ownerTrack?.languageCode ? ownerTrack : option);
              } catch {}
            }
            // a press during the read is the owner's new setting; otherwise put ours back again
            if (owner === 'pressed') captionBaseline = readCaptionKeys();
            else restoreCaptionKeys();
          }
          if (ownerCaptionsOn) showPlayerCaptions();
          resolve({ lines, reason, toggled: true, noCooldown: !sameVideo || !!owner });
          setTimeout(() => {
            restoreCaptionKeys();
            if (!borrowing) showPlayerCaptions();
            release();
          }, 1000);
        }
        const request = { videoId, track, finish };
        waiting = request;
        try {
          p.loadModule?.('captions');
          p.setOption('captions', 'track', option);
          restoreCaptionKeys();
        } catch {
          finish([], 'empty');
        }
      })).catch(() => resolve({ lines: [], reason: 'empty' }));
    }));
    playerRequests = run.catch(() => {});
    return run;
  }

  async function readTrack(videoId, track, pendingDirect) {
    const result = await (pendingDirect || fetchTrack(track));
    return result.lines.length ? result : fetchThroughPlayer(videoId, track);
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
    const { lines } = await readTrack(videoId, track);
    if (lines.length) post({ videoId, lang, kind: track.kind || 'manual', lines });
    else post({ videoId, lines: [], error: 'need_cc' });
  }

  let overlayCaptionRead;
  let translationCaptionRead;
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
      tracks.find((t) => isEnglishCaption(t) && t.kind !== 'asr');
    const lang = track?.languageCode?.slice(0, 2).toLowerCase();
    if (translation && lang !== 'en' && lang !== 'ru') {
      return reply({ error: track ? 'unsupported_language' : 'no_captions' });
    }
    if (!track) return reply({ error: 'no_english_author_captions' });
    const key = trackKey(videoId, track);
    // Both callers can need the same author track, including while its read is pending.
    const markRead = markCaptionReads.get(videoId);
    let read = [overlayCaptionRead, translationCaptionRead].find((item) => item?.key === key);
    if (!read) {
      const direct = (markRead?.key === key && markRead.direct) || fetchTrack(track);
      read = {
        key, videoId, track, direct,
        promise: readTrack(videoId, track, direct).catch(() => ({ lines: [], reason: 'empty' })),
      };
    }
    if (translation) translationCaptionRead = read;
    else overlayCaptionRead = read;
    const { lines } = await read.promise;
    if (!lines.length) {
      if (overlayCaptionRead === read) overlayCaptionRead = null;
      if (translationCaptionRead === read) translationCaptionRead = null;
    }
    if (currentVideoId() !== videoId) return reply({ error: 'video_changed' });
    if (!lines.length) return reply({ error: 'need_cc' });
    reply({ lang: translation ? lang : track.languageCode, kind: track.kind || 'manual', lines });
  }

  const markCaptionReads = new Map();
  const directFailures = new Map();

  function rememberMarkRead(videoId, read) {
    markCaptionReads.delete(videoId);
    markCaptionReads.set(videoId, read);
    while (markCaptionReads.size > 3) markCaptionReads.delete(markCaptionReads.keys().next().value);
  }

  function pruneDirectFailures() {
    const now = Date.now();
    for (const [videoId, { retryAt }] of directFailures) {
      if (retryAt <= now) directFailures.delete(videoId);
    }
  }

  function rememberDirectFailure(videoId, { reason, retryAt }) {
    if (retryAt > Date.now() && retryAt > (directFailures.get(videoId)?.retryAt ?? 0)) {
      directFailures.set(videoId, { reason, retryAt });
    }
  }

  function readMarkDirect(videoId, read) {
    if (read.direct) return read.direct;
    const failed = directFailures.get(videoId);
    if (failed) return { lines: [], reason: failed.reason };
    read.direct = fetchTrack(read.track).then((result) => {
      if (!result.lines.length) {
        rememberDirectFailure(videoId, result);
        delete read.direct;
      }
      return result;
    });
    return read.direct;
  }

  function spokenLanguage(response) {
    return audioLang(response) || captionLanguage(chooseTrack(captionTracks(response)));
  }

  async function loadMarkLines({ videoId, t, requestId, lateTextViaPlayer }) {
    const reply = (reason, payload) => window.postMessage({
      __subtitleTutor: 'yt-mark-lines-result', videoId, requestId, source: 'none', reason, ...payload,
    }, '*');
    const response = playerResponse();
    if (currentVideoId() !== videoId) return reply('changed');
    const changed = () => currentVideoId() !== videoId ||
      playerResponse()?.videoDetails?.videoId !== videoId;
    const tracks = captionTracks(response);
    if (!tracks.length) return reply('no_track');

    const spoken = spokenLanguage(response);
    const sameLanguage = (track) => spoken && captionLanguage(track) === spoken;
    const stillSpoken = () => spokenLanguage(playerResponse()) === spoken;
    const shared = [translationCaptionRead, overlayCaptionRead].find((read) =>
      read?.videoId === videoId && sameLanguage(read.track));

    function replyFrom(result, track, source) {
      if (changed()) return reply('changed');
      if (!stillSpoken()) return reply('wrong_lang');
      if (!result.lines.length) return reply(result.reason);
      result.cues ??= createCueTrack(result.lines.filter((line) => Number.isFinite(line.start)).sort((a, b) => a.start - b.start));
      const context = markTranscriptContext(result.cues, t);
      if (!context.cue) return reply('no_cue');
      return reply('ok', { ...context, source, lang: track.languageCode, kind: track.kind === 'asr' ? 'asr' : 'manual' });
    }
    if (shared) {
      const result = await shared.promise;
      if (!result.lines.length) rememberDirectFailure(videoId, await shared.direct);
      return replyFrom(result, shared.track, 'reuse');
    }

    const track = chooseTrack(tracks.filter(sameLanguage), spoken);
    if (!track) return reply('wrong_lang');
    const key = trackKey(videoId, track);
    let read = markCaptionReads.get(videoId);
    if (read?.key !== key) read = { key, track };
    rememberMarkRead(videoId, read);
    pruneDirectFailures();
    const direct = await readMarkDirect(videoId, read);
    if (changed()) return reply('changed');
    if (!stillSpoken()) return reply('wrong_lang');
    if (direct.lines.length) return replyFrom(direct, track, 'direct');
    // Only the isolated script can read the local setting after the direct request comes up empty.
    if (lateTextViaPlayer !== true) return reply(direct.reason, { canUsePlayer: true });
    read.player ??= fetchThroughPlayer(videoId, track, stillSpoken)
      .catch(() => ({ lines: [], reason: 'empty' }))
      .then((result) => {
        if (!result.lines.length) delete read.player;
        return result;
      });
    return replyFrom(await read.player, track, 'player');
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    if (e.data?.__subtitleTutor === 'yt-meta-request') publishMeta();
    if (e.data?.__subtitleTutor === 'yt-refetch') {
      active = true;
      clearPlayerCooldowns(); // the owner asked for the text again
      load(true);
    }
    if (e.data?.__subtitleTutor === 'yt-overlay-request') {
      void loadOverlay(e.data.videoId, e.data.requestId);
    }
    if (e.data?.__subtitleTutor === 'yt-translation-request') {
      void loadOverlay(e.data.videoId, e.data.requestId, true);
    }
    if (e.data?.__subtitleTutor === 'yt-cc-cleanup') cleanupCaptionTrace();
    if (e.data?.__subtitleTutor === 'yt-mark-lines' && typeof e.data.videoId === 'string' &&
        typeof e.data.requestId === 'string' && Number.isFinite(e.data.t)) {
      void loadMarkLines(e.data);
    }
  });
  document.addEventListener('yt-navigate-finish', () => {
    const videoId = currentVideoId();
    // the borrowed track belongs to the previous video: end the read now (storage back, captions off)
    if (waiting && waiting.videoId !== videoId) waiting.finish([], 'empty');
    if (videoId) rememberMarkRead(videoId, markCaptionReads.get(videoId));
    pruneDirectFailures();
    publishMeta();
    if (active) setTimeout(() => load(false), 800);
  });
  publishMeta();
})();
