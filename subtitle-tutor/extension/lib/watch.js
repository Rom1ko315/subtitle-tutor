// Watch accounting shared by the content script and Node tests.
(() => {
  function createWatchAccumulator() {
    let previousMs;
    let wasPlaying = false;
    let seconds = 0;
    return {
      tick({ nowMs, playing, muted, volume, rate }) {
        const audible = playing && !muted && volume > 0 && rate > 0;
        const gap = nowMs - previousMs;
        if (audible && wasPlaying && gap > 0 && gap <= 5000) seconds += gap / 1000;
        previousMs = nowMs;
        wasPlaying = audible;
      },
      drain() {
        const elapsed = seconds;
        seconds = 0;
        return elapsed;
      },
    };
  }

  function classifyLang(meta = {}, cfg = {}) {
    const normalize = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
    const channelId = normalize(meta.channelId);
    const channel = normalize(meta.channel);
    const exclusions = cfg.journal?.excludeChannels;
    if (normalize(meta.category) === 'music' || (Array.isArray(exclusions) && exclusions.some((entry) => {
      const value = normalize(entry);
      return value && (value === channelId || value === channel);
    }))) return 'excluded';
    const match = /^([a-z]{2})(?:[-_][a-z0-9]+)*$/.exec(normalize(meta.audioLang));
    return match?.[1] || 'unknown';
  }

  function prorateWatchSeconds({ seconds, startedAt, endedAt }, { muted, lastMuteChangeAt } = {}) {
    if (muted || !Number.isFinite(seconds) || seconds <= 0) return 0;
    if (!Number.isFinite(lastMuteChangeAt) || !Number.isFinite(startedAt) || !Number.isFinite(endedAt) ||
        endedAt <= startedAt || lastMuteChangeAt < startedAt || lastMuteChangeAt > endedAt) return seconds;
    return seconds * (endedAt - lastMuteChangeAt) / (endedAt - startedAt);
  }

  const watch = { createWatchAccumulator, classifyLang, prorateWatchSeconds };
  globalThis.ST_Watch = watch;
  if (typeof module !== 'undefined') module.exports = watch;
})();
