// Pair the Chrome command with its keydown fallback while allowing distinct key presses.
(() => {
  function createMarkKeyFilter() {
    let previous;
    return (key, at) => {
      if (key === 'm') return true;
      if (previous && previous.key !== key && at - previous.at < 300) {
        previous = null;
        return false;
      }
      previous = { key, at };
      return true;
    };
  }

  globalThis.ST_MarkKey = { createMarkKeyFilter };
  if (typeof module !== 'undefined') module.exports = globalThis.ST_MarkKey;
})();
