'use strict';
// Resource monitor (every 10 s):
//  - free VRAM < 1 GB or free RAM < 6 GB -> Whisper switches to `small` and Gemma is not loaded
//    (a Gemma that is already loaded keeps working);
//    restored when memory is back (with hysteresis, 3 calm checks in a row);
//  - Gemma is unloaded after N idle minutes and loaded again on the next request;
//  - "economy" profile: Whisper small and our Gemma instances unloaded.
const { execFile } = require('child_process');
const os = require('os');
const settings = require('./settings');
const whisper = require('./whisper');
const lm = require('./lmstudio');
const claude = require('./claude');
const router = require('./router');
const diag = require('./diag');
const log = require('./log').logger('resources');

const GB = 1024 ** 3;
const state = {
  vram: null, // {totalGb, usedGb, freeGb, name}
  ram: null,  // {totalGb, freeGb}
  degraded: false,
  reason: null,
  economyUnloadReason: null,
  calmChecks: 0,
  updatedAt: 0,
};

function queryGpu() {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 5000 },
      (err, out) => {
        if (err) return resolve(null);
        const [name, total, used, free] = out.trim().split('\n')[0].split(',').map((s) => s.trim());
        resolve({ name, totalGb: +total / 1024, usedGb: +used / 1024, freeGb: +free / 1024 });
      }
    );
  });
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function guard() {
  if (settings.get().profile === 'economy') return 'economy_profile';
  // Low memory only stops loading Gemma: blocking a loaded model frees nothing (it is most of
  // the used RAM itself) and kept translation off until a restart.
  return state.degraded && !lm.state.loaded ? 'low_memory' : null;
}
router.setResourceGuard(guard);

function normalWhisperModel() {
  return whisper.effectiveParams().model;
}

function updateEconomyUnloadReason(s) {
  const reason = s.profile === 'economy' && s.lmstudio.manageLoading && lm.state.hasExternalLoaded
    ? 'loaded_externally' : null;
  if (reason === state.economyUnloadReason) return;
  state.economyUnloadReason = reason;
  if (reason) log.info(lm.externalUnloadMessage);
}

async function unloadForEconomy(s) {
  updateEconomyUnloadReason(s);
  if (s.lmstudio.manageLoading && lm.state.hasOwnedLoaded) {
    await lm.unload();
    updateEconomyUnloadReason(settings.get());
  }
}

async function tick() {
  const s = settings.get();
  const m = { ...s.monitor };
  // Test-only overrides (see test/smoke.js); normal runs use config.json.
  if (process.env.ST_MIN_FREE_RAM_GB) m.minFreeRamGb = Number(process.env.ST_MIN_FREE_RAM_GB);
  if (process.env.ST_MIN_FREE_VRAM_GB) m.minFreeVramGb = Number(process.env.ST_MIN_FREE_VRAM_GB);
  const gpu = await queryGpu();
  state.vram = gpu && { name: gpu.name, totalGb: round1(gpu.totalGb), usedGb: round1(gpu.usedGb), freeGb: round1(gpu.freeGb) };
  state.ram = { totalGb: round1(os.totalmem() / GB), freeGb: round1(os.freemem() / GB) };
  state.updatedAt = Date.now();

  const lowVram = gpu && gpu.freeGb < m.minFreeVramGb;
  const lowRam = os.freemem() / GB < m.minFreeRamGb;
  if (lowVram || lowRam) {
    state.calmChecks = 0;
    if (!state.degraded) {
      state.degraded = true;
      state.reason = lowVram ? `мало видеопамяти: ${gpu.freeGb.toFixed(1)} ГБ` : `мало ОЗУ: ${(os.freemem() / GB).toFixed(1)} ГБ`;
      log.warn(`degraded mode ON (${state.reason}): Whisper -> ${s.whisper.degradedModel}`);
      diag.record('degraded', { on: true, reason: state.reason, freeRamGb: round1(os.freemem() / GB), freeVramGb: gpu ? round1(gpu.freeGb) : null, gemmaLoaded: !!lm.state.loaded });
      whisper.switchModel(s.whisper.degradedModel).catch((e) => log.error(e.message));
    }
  } else if (state.degraded) {
    // Coming back costs ~1 GB VRAM (turbo vs small) — require headroom for that, 3 checks in a row.
    const calm = (!gpu || gpu.freeGb >= m.minFreeVramGb + 1.5) && os.freemem() / GB >= m.minFreeRamGb + 2;
    state.calmChecks = calm ? state.calmChecks + 1 : 0;
    if (state.calmChecks >= 3) {
      state.degraded = false;
      state.reason = null;
      log.info('degraded mode OFF: resources are back');
      diag.record('degraded', { on: false, freeRamGb: round1(os.freemem() / GB) });
      if (s.profile !== 'economy') whisper.switchModel(normalWhisperModel()).catch((e) => log.error(e.message));
    }
  }

  await lm.refresh();
  const current = settings.get();
  if (current.profile === 'economy') {
    await unloadForEconomy(current);
  } else {
    updateEconomyUnloadReason(current);
    if (lm.state.hasOwnedLoaded && current.lmstudio.manageLoading) {
      if (!lm.state.lastUsed) lm.state.lastUsed = Date.now();
      const limit = current.lmstudio.idleUnloadMinutes;
      const idleBefore = Date.now() - limit * 60000;
      if (limit > 0 && lm.state.lastUsed <= idleBefore) await lm.unload({ idleBefore });
    }
  }

  if (s.claudeEnabled === true && claude.state.available === false && Date.now() - claude.state.checkedAt > 60000) claude.check();
}

let timer = null;
function start() {
  const run = () => tick().catch((e) => log.error('tick: ' + e.message));
  run();
  timer = setInterval(run, settings.get().monitor.intervalSec * 1000);
}

function applyProfile(profile) {
  const s = settings.get();
  if (profile === 'economy') {
    whisper.switchModel(s.whisper.degradedModel).catch(() => {});
    lm.refresh().then(() => {
      const current = settings.get();
      if (current.profile === 'economy') return unloadForEconomy(current);
    }).catch((e) => log.warn('unload: ' + e.message));
  } else {
    updateEconomyUnloadReason(s);
    if (!state.degraded) whisper.switchModel(normalWhisperModel()).catch(() => {});
  }
}

function stop() {
  clearInterval(timer);
}

module.exports = { start, stop, state, tick, applyProfile, guard };
