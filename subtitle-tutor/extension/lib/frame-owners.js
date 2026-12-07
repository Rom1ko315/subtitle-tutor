(() => {
  const FRAME_LEASE_MS = 5000;

  function selectFrameOwners(candidates, audibleScore, subtitleScore, now) {
    let watch = null;
    let subtitles = null;
    const expired = [];
    for (const [id, candidate] of candidates) {
      if (now - candidate.seen > FRAME_LEASE_MS) {
        expired.push(id);
        continue;
      }
      if (candidate.score > audibleScore) {
        audibleScore = candidate.score;
        watch = candidate.frame;
      }
      if (candidate.subtitleScore > subtitleScore) {
        subtitleScore = candidate.subtitleScore;
        subtitles = candidate.frame;
      }
    }
    return { watch, subtitles, expired };
  }

  globalThis.ST_FrameOwners = { FRAME_LEASE_MS, selectFrameOwners };
  if (typeof module !== 'undefined') module.exports = { FRAME_LEASE_MS, selectFrameOwners };
})();
