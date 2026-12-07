// Use the declarative bundle, including its world and frame scope, for late injection.
(() => {
  function scriptInjection(manifest, script, tabId) {
    const entry = manifest.content_scripts.find(({ js }) => js.includes(script));
    const injection = { target: { tabId, allFrames: entry.all_frames === true }, files: entry.js };
    if (entry.world) injection.world = entry.world;
    return injection;
  }

  globalThis.ST_ScriptInjection = { scriptInjection };
  if (typeof module !== 'undefined') module.exports = { scriptInjection };
})();
