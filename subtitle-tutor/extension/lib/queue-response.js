(() => {
  function queueResponseAction(status) {
    if (status >= 200 && status < 300) return 'ok';
    if (status >= 400 && status < 500) return 'drop';
    return 'retry';
  }

  globalThis.ST_QueueResponse = { queueResponseAction };
  if (typeof module !== 'undefined') module.exports = { queueResponseAction };
})();
