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

  function cueIndex({ lines, ends, maxEnds }, t) {
    if (!Number.isFinite(t)) return -1;
    for (let i = firstAfter(lines, t, EARLY) - 1; i >= 0 && maxEnds[i] + LATE >= t; i--) {
      if (ends[i] + LATE >= t) return i;
    }
    return -1;
  }

  function neighbours(lines, index) {
    if (index < 0 || index >= lines.length) return { lines: [], index: -1 };
    const start = Math.max(0, index - 1);
    return { lines: lines.slice(start, index + 2), index: index - start };
  }

  function markNeighbours(track, t) {
    const { lines, ends, maxEnds } = track;
    const index = cueIndex(track, t);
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

  function mergeCueLines(lines, added) {
    const unique = new Map([...lines, ...added].map((line) => [JSON.stringify([line.start, line.end, line.text]), line]));
    return [...unique.values()].sort((a, b) => a.start - b.start);
  }

  const cues = { createCueTrack, cueIndex, neighbours, markNeighbours, mergeCueLines };
  globalThis.ST_Cues = cues;
  if (typeof module !== 'undefined') module.exports = cues;
})();
