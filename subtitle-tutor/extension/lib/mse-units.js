// Cuts the byte stream a player appends to an audio SourceBuffer into pieces ffmpeg can decode.
// Players append arbitrary byte ranges (YouTube sends a cluster in 1–15 KB pieces), so one append is
// not a decodable fragment. The splitter keeps the unfinished tail and returns the initialization
// segment once and every whole media unit (a WebM Cluster, an MP4 moof+mdat) with its time taken
// from the container itself.
(() => {
  const EBML = 0x1a45dfa3;
  const SEGMENT = 0x18538067;
  const CLUSTER = 0x1f43b675;
  const INFO = 0x1549a966;
  const TRACKS = 0x1654ae6b;
  const TIMECODE_SCALE = 0x2ad7b1;
  const TIMECODE = 0xe7;
  const SIMPLE_BLOCK = 0xa3;
  const BLOCK_GROUP = 0xa0;
  const BLOCK = 0xa1;
  const FRAME = 0.02; // s: the last block's length when the cluster does not show it (Opus frames)

  const concat = (a, b) => {
    if (!a.length) return b;
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  const indexOf = (u8, bytes, from) => {
    for (let i = from; i + bytes.length <= u8.length; i++) {
      let k = 0;
      while (k < bytes.length && u8[i + k] === bytes[k]) k++;
      if (k === bytes.length) return i;
    }
    return -1;
  };
  const uint = (u8, p, n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + u8[p + i];
    return v;
  };

  // ---------------- WebM (EBML) ----------------
  const CLUSTER_BYTES = [0x1f, 0x43, 0xb6, 0x75];
  const EBML_BYTES = [0x1a, 0x45, 0xdf, 0xa3];

  // {value, len} of a variable-length number; null when incomplete; {bad} when invalid.
  function vint(u8, p, isId) {
    if (p >= u8.length) return null;
    const first = u8[p];
    let len = 1;
    while (len <= 8 && !(first & (0x100 >> len))) len++;
    if (len > (isId ? 4 : 8)) return { bad: true };
    if (p + len > u8.length) return null;
    let value = isId ? first : first & ((0x100 >> len) - 1);
    let ones = value === (0x100 >> len) - 1;
    for (let i = 1; i < len; i++) {
      value = value * 256 + u8[p + i];
      if (u8[p + i] !== 0xff) ones = false;
    }
    return { value, len, unknown: !isId && ones };
  }

  // Element header at p: {id, hdr, size|null (unknown)}; null when incomplete; {bad} when invalid.
  function element(u8, p) {
    const id = vint(u8, p, true);
    if (!id || id.bad) return id;
    const size = vint(u8, p + id.len, false);
    if (!size || size.bad) return size;
    return { id: id.value, hdr: id.len + size.len, size: size.unknown ? null : size.value };
  }

  function webmTimes(u8, from, to, scale, offset) {
    let tc = null;
    const blocks = [];
    const block = (p) => {
      const track = vint(u8, p, false);
      if (track && !track.bad && p + track.len + 2 <= to) {
        const rel = (u8[p + track.len] << 8) | u8[p + track.len + 1];
        blocks.push(rel >= 0x8000 ? rel - 0x10000 : rel);
      }
    };
    for (let p = from; p < to;) {
      const e = element(u8, p);
      if (!e || e.bad || e.size == null) break;
      const data = p + e.hdr;
      if (e.id === TIMECODE) tc = uint(u8, data, e.size);
      else if (e.id === SIMPLE_BLOCK) block(data);
      else if (e.id === BLOCK_GROUP) {
        for (let q = data; q < data + e.size;) {
          const c = element(u8, q);
          if (!c || c.bad || c.size == null) break;
          if (c.id === BLOCK) block(q + c.hdr);
          q += c.hdr + c.size;
        }
      }
      p = data + e.size;
    }
    if (tc == null || !blocks.length) return null;
    const sec = scale / 1e9;
    const last = blocks[blocks.length - 1];
    const step = blocks.length > 1 ? (last - blocks[blocks.length - 2]) * sec : FRAME;
    return {
      start: offset + (tc + Math.min(...blocks)) * sec,
      end: offset + (tc + last) * sec + (step > 0 ? step : FRAME),
    };
  }

  function webmSplitter() {
    let buf = new Uint8Array(0);
    let init = null;
    let building = null; // init segment bytes while its elements arrive
    let scale = 1e6;

    function push(chunk, offset) {
      const out = { init: null, units: [] };
      // a new unit at the start of an append means the unfinished one will never be completed
      if (buf.length && (indexOf(chunk.subarray(0, 4), CLUSTER_BYTES, 0) === 0 || indexOf(chunk.subarray(0, 4), EBML_BYTES, 0) === 0)) {
        buf = new Uint8Array(0);
      }
      buf = concat(buf, chunk);
      let p = 0;
      const finishInit = () => {
        if (!building) return;
        init = building;
        building = null;
        out.init = init;
      };
      for (;;) {
        const e = element(buf, p);
        if (!e) break;
        if (e.bad || (e.size == null && e.id !== SEGMENT && e.id !== CLUSTER)) {
          // lost the element boundaries: go on from the next cluster or header
          const next = [indexOf(buf, CLUSTER_BYTES, p + 1), indexOf(buf, EBML_BYTES, p + 1)].filter((i) => i >= 0);
          if (!next.length) {
            p = Math.max(p, buf.length - 3);
            break;
          }
          p = Math.min(...next);
          continue;
        }
        if (e.id === SEGMENT) {
          // only its header: the children follow at the top level
          if (building) building = concat(building, buf.slice(p, p + e.hdr));
          p += e.hdr;
          continue;
        }
        let end = e.size == null ? indexOf(buf, CLUSTER_BYTES, p + e.hdr) : p + e.hdr + e.size;
        if (end < 0 || end > buf.length) break;
        if (e.id === EBML) {
          building = buf.slice(p, end);
          scale = 1e6;
        } else if (e.id === CLUSTER) {
          finishInit();
          const times = init && webmTimes(buf, p + e.hdr, end, scale, offset);
          if (times) out.units.push({ ...times, data: buf.slice(p, end) });
        } else if (building) {
          building = concat(building, buf.slice(p, end));
          if (e.id === INFO) {
            for (let q = p + e.hdr; q < end;) {
              const c = element(buf, q);
              if (!c || c.bad || c.size == null) break;
              if (c.id === TIMECODE_SCALE) scale = uint(buf, q + c.hdr, c.size) || 1e6;
              q += c.hdr + c.size;
            }
          }
          if (e.id === TRACKS) finishInit();
        }
        p = end;
      }
      buf = buf.slice(p);
      return out;
    }

    return { push, reset: () => { buf = new Uint8Array(0); }, size: () => buf.length + (building ? building.length : 0) };
  }

  // ---------------- fragmented MP4 ----------------
  const type = (u8, p) => String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
  const UNIT_START = new Set(['ftyp', 'moov', 'styp', 'moof']);

  // Box at p: {type, hdr, size}; null when incomplete; {bad} when invalid.
  function box(u8, p) {
    if (p + 8 > u8.length) return null;
    const t = type(u8, p);
    if (!/^[\x20-\x7e]{4}$/.test(t)) return { bad: true };
    let size = uint(u8, p, 4);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > u8.length) return null;
      size = uint(u8, p + 8, 8);
      hdr = 16;
    }
    if (size < hdr) return { bad: true }; // 0 (to the end of the stream) cannot be cut either
    return { type: t, hdr, size };
  }

  function child(u8, from, to, name) {
    for (let p = from; p + 8 <= to;) {
      const b = box(u8, p);
      if (!b || b.bad) return null;
      if (b.type === name) return { from: p + b.hdr, to: p + b.size };
      p += b.size;
    }
    return null;
  }
  const path = (u8, from, to, names) => names.reduce((r, n) => r && child(u8, r.from, r.to, n), { from, to });

  function mp4Times(u8, from, to, meta, offset) {
    const traf = path(u8, from, to, ['traf']);
    const tfdt = traf && child(u8, traf.from, traf.to, 'tfdt');
    const tfhd = traf && child(u8, traf.from, traf.to, 'tfhd');
    const trun = traf && child(u8, traf.from, traf.to, 'trun');
    if (!tfdt || !trun || !meta.timescale) return null;
    const base = u8[tfdt.from] === 1 ? uint(u8, tfdt.from + 4, 8) : uint(u8, tfdt.from + 4, 4);
    let fallback = meta.duration;
    if (tfhd) {
      const hf = uint(u8, tfhd.from + 1, 3);
      if (hf & 8) fallback = uint(u8, tfhd.from + 8 + (hf & 1 ? 8 : 0) + (hf & 2 ? 4 : 0), 4);
    }
    const flags = uint(u8, trun.from + 1, 3);
    const count = uint(u8, trun.from + 4, 4);
    let duration = 0;
    if (flags & 0x100) {
      const first = trun.from + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      const stride = 4 + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0) + (flags & 0x800 ? 4 : 0);
      for (let i = 0; i < count && first + i * stride + 4 <= trun.to; i++) duration += uint(u8, first + i * stride, 4);
    } else duration = count * fallback;
    if (!(duration > 0)) return null;
    return { start: offset + base / meta.timescale, end: offset + (base + duration) / meta.timescale };
  }

  function mp4Splitter() {
    let buf = new Uint8Array(0);
    let init = null;
    let building = null;
    const meta = { timescale: 0, duration: 0 };

    function push(chunk, offset) {
      const out = { init: null, units: [] };
      if (buf.length && chunk.length >= 8 && UNIT_START.has(type(chunk, 0))) buf = new Uint8Array(0);
      buf = concat(buf, chunk);
      let p = 0;
      for (;;) {
        const b = box(buf, p);
        if (!b) break;
        if (b.bad) {
          // lost the box boundaries: go on from the next fragment or header
          const next = ['moof', 'ftyp', 'moov'].map((t) => indexOf(buf, [...t].map((c) => c.charCodeAt(0)), p + 5) - 4).filter((i) => i > p);
          if (!next.length) {
            p = Math.max(p, buf.length - 7);
            break;
          }
          p = Math.min(...next);
          continue;
        }
        let end = p + b.size;
        if (end > buf.length) break;
        if (b.type === 'ftyp') building = buf.slice(p, end);
        else if (b.type === 'moov') {
          building = concat(building || new Uint8Array(0), buf.slice(p, end));
          const mdhd = path(buf, p + b.hdr, end, ['trak', 'mdia', 'mdhd']);
          meta.timescale = mdhd ? uint(buf, mdhd.from + (buf[mdhd.from] === 1 ? 20 : 12), 4) : 0;
          const trex = path(buf, p + b.hdr, end, ['mvex', 'trex']);
          meta.duration = trex ? uint(buf, trex.from + 12, 4) : 0;
          init = building;
          building = null;
          out.init = init;
        } else if (b.type === 'moof') {
          const m = box(buf, end);
          if (!m) break;
          if (!m.bad && m.type === 'mdat') {
            if (end + m.size > buf.length) break;
            const times = init && mp4Times(buf, p + b.hdr, end, meta, offset);
            end += m.size;
            if (times) out.units.push({ ...times, data: buf.slice(p, end) });
          }
        }
        p = end;
      }
      buf = buf.slice(p);
      return out;
    }

    return { push, reset: () => { buf = new Uint8Array(0); }, size: () => buf.length + (building ? building.length : 0) };
  }

  // null for a buffer whose appends are not split (MP3, ADTS: every append decodes on its own)
  function createMseSplitter(mime) {
    if (/^audio\/webm/i.test(mime)) return webmSplitter();
    if (/^audio\/mp4/i.test(mime)) return mp4Splitter();
    return null;
  }

  const api = { createMseSplitter };
  globalThis.ST_MseUnits = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
