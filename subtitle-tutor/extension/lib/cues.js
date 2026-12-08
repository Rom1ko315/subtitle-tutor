// Cues are sorted by start; a later cue wins when cues overlap.
(() => {
  const EARLY = 0.1;
  const LATE = 0.25;

  function createCueTrack(lines) {
    const ends = lines.map((line, i) => Number.isFinite(line.end) && line.end > line.start
      ? line.end : lines[i + 1]?.start ?? line.start + 4);
    let furthest = -Infinity;
    const maxEnds = ends.map((end) => (furthest = Math.max(furthest, end)));
    return { lines, ends, maxEnds };
  }

  function firstAfter(lines, t, early = 0) {
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (lines[mid].start - early <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function cueIndex({ lines, ends, maxEnds }, t, early = EARLY, late = LATE) {
    if (!Number.isFinite(t)) return -1;
    for (let i = firstAfter(lines, t, early) - 1; i >= 0 && maxEnds[i] + late >= t; i--) {
      if (ends[i] + late >= t) return i;
    }
    return -1;
  }

  function neighbours(lines, index) {
    if (index < 0 || index >= lines.length) return { lines: [], index: -1 };
    const start = Math.max(0, index - 1);
    return { lines: lines.slice(start, index + 2), index: index - start };
  }

  function markNeighbours(track, t, early, late) {
    const { lines, ends, maxEnds } = track;
    const index = cueIndex(track, t, early, late);
    if (index >= 0) return { cue: lines[index], prev: lines[index - 1], next: lines[index + 1] };
    if (!Number.isFinite(t)) return {};

    const upcoming = firstAfter(lines, t);
    let finished = upcoming - 1;
    // Overlapping cues may finish in a different order than they start.
    for (let i = finished - 1; i >= 0 && maxEnds[i] > ends[finished]; i--) {
      if (ends[i] > ends[finished]) finished = i;
    }
    return { prev: lines[finished], next: lines[upcoming] };
  }

  function markTranscriptContext(track, t, graceSec = 2) {
    let { cue, prev, next } = markNeighbours(track, t, 0, 0);
    if (!cue && prev) {
      const { lines, ends } = track;
      const index = lines.indexOf(prev);
      if (t > ends[index] + graceSec) return {};
      cue = prev;
      prev = lines[index - 1];
      next = lines[index + 1];
    }
    return cue ? { cue: cue.text, prev: prev?.text || '', next: next?.text || '' } : {};
  }

  function sameMarkLine(a, b) {
    const normalize = (text) => (typeof text === 'string' ? text : '').normalize('NFC').toLowerCase()
      .replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/\p{P}/gu, '').replace(/\s+/g, ' ').trim();
    const context = ({ prev, cue, next }) => normalize([prev, cue, next].join(' '));
    const contains = (full, part) => !!part && ` ${full} `.includes(` ${part} `);
    const left = normalize(a.cue);
    const right = normalize(b.cue);
    return left === right || contains(context(a), right) || contains(context(b), left);
  }

  function mergeCueLines(lines, added) {
    const unique = new Map([...lines, ...added].map((line) => [JSON.stringify([line.start, line.end, line.text]), line]));
    return [...unique.values()].sort((a, b) => a.start - b.start);
  }

  // Speech recognition can hear a stretch again and send a better line for it. A line that is mostly
  // (over half) covered by a newer one is the old version: the newer replaces it, otherwise the old
  // one, starting a bit later, would win the overlap and stay on screen.
  const covers = (newer, old) =>
    Math.min(newer.end, old.end) - Math.max(newer.start, old.start) > 0.5 * Math.max(0, old.end - old.start);

  function replaceCueLines(lines, added) {
    const key = (line) => JSON.stringify([line.start, line.end, line.text]);
    const fresh = added.filter((line) => Number.isFinite(line.end) && line.end > line.start);
    const known = new Set(lines.map(key));
    const kept = lines.filter((old) => !fresh.some((line) => !known.has(key(line)) && covers(line, old)));
    return mergeCueLines(kept, added);
  }

  const cues = { createCueTrack, cueIndex, neighbours, markNeighbours, markTranscriptContext, sameMarkLine,
    mergeCueLines, replaceCueLines, covers };
  globalThis.ST_Cues = cues;
  if (typeof module !== 'undefined') module.exports = cues;
})();
