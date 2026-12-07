// MAIN world, all frames. Taps the audio that the page's own player has already downloaded and buffered
// ahead (Media Source Extensions), so the server can recognize speech before it is heard. Nothing is
// fetched: these are the bytes the player appended to its audio SourceBuffer. Recent fragments are kept
// in memory; they go out (window.postMessage -> content.js -> background -> server) only while
// a stream is active.
(() => {
  if (window.__stMseTap || typeof MediaSource === 'undefined' || typeof SourceBuffer === 'undefined') return;
  window.__stMseTap = true;

  const MAX_BYTES = 4 * 1024 * 1024; // ~4 min of typical AAC audio: more than players buffer ahead
  const msUrl = new WeakMap(); // MediaSource -> blob: URL it was attached by
  const meta = new WeakMap(); // audio SourceBuffer -> {id, mime, ms, init}
  // for the diagnostics heartbeat (bytes waiting for a whole unit); weak, so old players can be collected
  const splitters = new Set(); // WeakRef<splitter>
  const track = (split) => {
    if (!split) return;
    if (splitters.size > 20) for (const ref of splitters) if (!ref.deref()) splitters.delete(ref);
    splitters.add(new WeakRef(split));
  };
  let nextId = 1;
  let kept = []; // {id, mime, src, start, end, init, data}
  let bytes = 0;
  let forward = false;
  const isYouTube = /(^|\.)(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(location.hostname);
  const isAd = () => isYouTube && !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');

  const origUrl = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const url = origUrl.apply(this, arguments);
    try {
      if (obj instanceof MediaSource) msUrl.set(obj, url);
    } catch {}
    return url;
  };

  const { createMseSplitter } = globalThis.ST_MseUnits;
  const origAdd = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (mime) {
    const sb = origAdd.apply(this, arguments);
    // audio-only buffers: a muxed video buffer would mean keeping the whole video
    if (/^audio\//i.test(String(mime))) {
      const split = createMseSplitter(String(mime));
      track(split);
      meta.set(sb, { id: nextId++, mime: String(mime), ms: this, init: null, split });
    }
    return sb;
  };

  const ranges = (sb) => {
    const r = [];
    try {
      for (let i = 0; i < sb.buffered.length; i++) r.push([sb.buffered.start(i), sb.buffered.end(i)]);
    } catch {}
    return r;
  };
  // parts of `after` not covered by `before` (the player may evict old data in the same step)
  function added(before, after) {
    const out = [];
    for (let [s, e] of after) {
      for (const [bs, be] of before) {
        if (be <= s || bs >= e) continue;
        if (bs > s) out.push([s, bs]);
        s = Math.max(s, be);
      }
      if (e > s) out.push([s, e]);
    }
    return out.filter(([s, e]) => e - s > 0.05);
  }
  const isInit = (u8) => {
    const box = String.fromCharCode(u8[4], u8[5], u8[6], u8[7]);
    return box === 'ftyp' || box === 'moov' || (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3);
  };

  function post(f) {
    window.postMessage({ __stMse: 'frag', id: f.id, mime: f.mime, src: f.src, start: f.start, end: f.end, init: f.init, data: f.data }, '*');
  }

  function keep(f) {
    kept.push(f);
    bytes += f.data.byteLength;
    while (bytes > MAX_BYTES && kept.length > 1) bytes -= kept.shift().data.byteLength;
    if (forward) post(f);
  }

  // WebM and MP4: the appended bytes are a stream cut anywhere (YouTube sends a cluster in small
  // pieces), so they are reassembled into whole clusters / moof+mdat pairs timed from the container.
  function appendSplit(sb, m, data) {
    const src = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const { init, units } = m.split.push(src.slice(), Number(sb.timestampOffset) || 0);
    if (init) m.init = init.buffer;
    if (!units.length || isAd()) return;
    const url = msUrl.get(m.ms) || '';
    for (const u of units) keep({ id: m.id, mime: m.mime, src: url, start: u.start, end: u.end, init: m.init, data: u.data.buffer });
  }

  const origAppend = SourceBuffer.prototype.appendBuffer;
  SourceBuffer.prototype.appendBuffer = function (data) {
    const m = meta.get(this);
    if (m?.split) {
      // after the call: an append the browser refused is appended again by the player
      const r = origAppend.apply(this, arguments);
      try {
        appendSplit(this, m, data);
      } catch {}
      return r;
    }
    if (m) {
      // other audio (MP3, ADTS): every append decodes on its own
      try {
        const src = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const copy = src.slice().buffer; // the player may reuse its buffer
        const before = ranges(this);
        const init = src.length >= 8 && isInit(src);
        const appendingAd = isAd();
        this.addEventListener(
          'updateend',
          () => {
            const parts = added(before, ranges(this));
            if (!parts.length) {
              if (init) m.init = copy; // initialization segment: needed to decode the fragments after it
              return;
            }
            if (appendingAd || isAd()) return;
            // a fragment that carries its own header decodes without the stored one
            const f = { id: m.id, mime: m.mime, src: msUrl.get(m.ms) || '', start: parts[0][0], end: parts[parts.length - 1][1], init: init ? null : m.init, data: copy };
            keep(f);
          },
          { once: true }
        );
      } catch {}
    }
    return origAppend.apply(this, arguments);
  };

  // abort() resets the browser's parser: an unfinished cluster will not be continued
  const origAbort = SourceBuffer.prototype.abort;
  SourceBuffer.prototype.abort = function () {
    meta.get(this)?.split?.reset();
    return origAbort.apply(this, arguments);
  };

  const origChangeType = SourceBuffer.prototype.changeType;
  if (origChangeType) {
    SourceBuffer.prototype.changeType = function (mime) {
      const r = origChangeType.apply(this, arguments);
      const m = meta.get(this);
      if (m) {
        Object.assign(m, { mime: String(mime), init: null, split: createMseSplitter(String(mime)) });
        track(m.split);
      }
      return r;
    };
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data.__stMse !== 'string') return;
    if (e.data.__stMse === 'on') {
      forward = true;
      // what is still ahead of (or just behind) the playback position of the video it belongs to
      const pos = new Map();
      for (const v of document.querySelectorAll('video')) if (v.src) pos.set(v.src, v.currentTime);
      kept.filter((f) => !pos.has(f.src) || f.end > pos.get(f.src) - 5).forEach(post);
    } else if (e.data.__stMse === 'off') {
      forward = false;
    } else if (e.data.__stMse === 'stats') {
      let split = 0;
      for (const ref of splitters) {
        const sp = ref.deref();
        if (sp) split += sp.size();
        else splitters.delete(ref);
      }
      window.postMessage({ __stMse: 'stats-r', keptBytes: bytes, splitBytes: split, buffers: splitters.size }, '*');
    }
  });
})();
