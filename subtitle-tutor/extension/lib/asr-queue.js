// Serialize audio appends and omit initialization bytes already accepted for this buffer.
(() => {
  function createAsrQueue(push) {
    const inits = new Map();
    let tail = Promise.resolve();
    let pending = 0;
    let generation = 0;
    let closed = false;

    return {
      enqueue(fragment) {
        pending++;
        const run = tail.then(async () => {
          if (closed) return;
          const current = generation;
          const { sb, init } = fragment;
          const repeated = init != null && inits.get(sb) === init;
          await push({ ...fragment, init: repeated ? undefined : init ?? null, reuseInit: repeated || undefined });
          if (init != null && current === generation) inits.set(sb, init);
        }).finally(() => { pending--; });
        tail = run.catch(() => {});
        return run;
      },
      get pending() { return pending; },
      reset() {
        generation++;
        inits.clear();
      },
      close() {
        closed = true;
        return tail;
      },
    };
  }

  const queue = { createAsrQueue };
  globalThis.ST_AsrQueue = queue;
  if (typeof module !== 'undefined') module.exports = queue;
})();
