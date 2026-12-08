'use strict';
// Subtitle Tutor local server: http://127.0.0.1:8765
const express = require('express');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const settings = require('./settings');
const { dataDir, settingsFile, tunedFile } = require('./paths');
const { isAllowedHost, isAllowedOrigin } = require('./cors');
const whisper = require('./whisper');
const tts = require('./tts');
const claude = require('./claude');
const lm = require('./lmstudio');
const router = require('./router');
const resources = require('./resources');
const vocab = require('./vocab');
const local = require('./local');
const media = require('./local/media');
const learning = require('./learning/routes');
const journal = require('./learning/journal');
const marks = require('./learning/marks');
const pool = require('./learning/pool');
const review = require('./learning/review');
const repeat = require('./learning/repeat');
const conversationCore = require('./conversation');
const adapt = require('./learning/adapt');
const passive = require('./learning/passive');
const streamAsr = require('./stream-asr');
const diag = require('./diag');
const { detectLang } = require('./lang');
const log = require('./log').logger('server');

const VERSION = require('./package.json').version;
const startedAt = Date.now();
const app = express();

// ---------- CORS: only our Chrome extension (and local tools without Origin, e.g. tests/curl) ----------
app.use((req, res, next) => {
  if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
    return res.status(403).json({ error: 'Invalid Host header' });
  }
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin, settings.get())) {
    log.warn(`blocked request from origin ${origin} ${req.method} ${req.path}`);
    return res.status(403).json({ error: 'Доступ разрешён только расширению Subtitle Tutor' });
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});

app.use((req, res, next) => {
  const controller = new AbortController();
  const abort = () => { if (!res.writableFinished) controller.abort(); };
  req.modelSignal = controller.signal;
  req.once('close', () => {
    // IncomingMessage also closes after a complete body on a healthy socket.
    if (!req.complete || req.socket.destroyed) abort();
  });
  res.once('close', abort);
  next();
});

app.use('/transcribe', express.raw({ type: () => true, limit: '30mb' }));
app.use(express.json({ limit: '5mb' }));
app.use('/local', local.router);
app.use('/assess', learning.assess);
app.use('/learning', learning.learning);
app.use('/journal', journal);
app.use('/marks', marks.router);
app.get('/pool', (req, res) => {
  const limit = Number(req.query.limit);
  res.json(pool.list(req.query.active === '1', Number.isInteger(limit) && limit >= 1 && limit <= 500 ? limit : 500));
});
// {terms, line} or a batch {items: [{terms, line}]} from the extension's background.
app.post('/pool/seen', (req, res) => {
  const b = req.body || {};
  const entries = Array.isArray(b.items) ? b.items : b.items === undefined ? [b] : null;
  const valid = (e) => Array.isArray(e?.terms) && e.terms.every((x) => typeof x === 'string') &&
    typeof e.line === 'string' && e.line.trim();
  if (!entries?.length || !entries.every(valid)) return res.status(400).json({ error: 'terms/line' });
  const clean = entries.slice(0, 100).map((e) => ({ terms: e.terms.slice(0, 50).map((x) => x.slice(0, 300)), line: e.line.slice(0, 1000) }));
  try {
    res.json({ ok: true, counted: pool.seen(clean) });
  } catch (e) {
    log.warn(`pool/seen: ${e.code || e.message}`);
    res.status(500).json({ error: 'pool_seen_failed' });
  }
});
// /review/run and /review/last; the legacy POST /review (chat-style review) falls through below.
app.use('/review', review.router);
app.use('/repeat', repeat.router);

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    if (req.modelSignal.aborted) return;
    log.error(`${req.method} ${req.path}: ${e.message}`);
    const detail = e.code === 'local_failed' ? e.detail : undefined;
    res.status(e.status || 500).json({ error: e.message, detail, errors: e.errors, reason: e.reason, freeRamGb: e.freeRamGb });
  });

function bad(msg) {
  return Object.assign(new Error(msg), { status: 400 });
}

// ---------- autotune ----------
const autotune = { running: false, lastRunAt: null, error: null, result: null, log: [] };

let pendingAutotunes = 0;
function runAutotune(options = {}) {
  if (!options.quick) {
    pendingAutotunes++;
    autotune.running = true;
  }
  return lm.withModelLock(() => startAutotune(options)).finally(() => {
    if (!options.quick) autotune.running = --pendingAutotunes > 0;
  });
}

function startAutotune({ force = false, quick = false, profile, profileChange = false } = {}) {
  return new Promise((resolve) => {
    const args = [path.join(__dirname, 'autotune.py'), '--json'];
    if (force) args.push('--force');
    if (quick) args.push('--quick');
    if (profile) args.push('--profile', profile);
    if (profileChange) args.push('--owned-instances', JSON.stringify([...lm.state.owned.values()].flat()));
    if (whisper.state.status === 'ready') args.push('--whisper-resident');
    autotune.error = null;
    autotune.log = [];
    log.info('autotune ' + args.slice(1).join(' '));
    if (process.env.ST_DATA_DIR) {
      args.push('--data-dir', dataDir(), '--settings-file', settingsFile(), '--tuned-file', tunedFile());
    }
    const p = spawn(settings.pythonPath(), args, { cwd: __dirname, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let result = null;
    let err = '';
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trimEnd();
        buf = buf.slice(i + 1);
        if (line.startsWith('@@RESULT ')) {
          try {
            result = JSON.parse(line.slice(9));
          } catch {}
        } else if (line) {
          autotune.log.push(line);
          log.info('[autotune] ' + line);
        }
      }
    });
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', (e) => {
      autotune.error = `Python не найден: ${e.message}`;
      resolve(null);
    });
    p.on('close', (code) => {
      autotune.lastRunAt = new Date().toISOString();
      if (code !== 0 || !result) {
        autotune.error = `autotune завершился с кодом ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`;
        log.error(autotune.error);
      } else autotune.result = result;
      resolve(result);
    });
  });
}

// Loads Gemma with tuned parameters unless it is already loaded (mismatch is reported to the panel).
async function ensureGemma() {
  const s = settings.get();
  const t = settings.readTuned();
  if (s.profile === 'economy' || !s.lmstudio.manageLoading || !t || !t.gemma || !t.gemma.enabled) return;
  await lm.refresh();
  if (lm.state.reachable && !lm.state.loaded && lm.state.textModel) {
    lm.load().catch((e) => log.warn('Gemma load: ' + e.message));
  } else if (lm.state.mismatch) {
    log.warn(`Gemma loaded with other params: ${JSON.stringify(lm.state.mismatch)} — asking in the panel`);
  }
}

async function applyTuned(prevWhisperModel) {
  const t = settings.readTuned();
  if (!t) return;
  const want = whisper.effectiveParams().model;
  if (whisper.state.status === 'ready' && prevWhisperModel && want !== prevWhisperModel && !resources.state.degraded) {
    await whisper.switchModel(want).catch((e) => log.error(e.message));
  }
}

// ---------- routes ----------
app.get('/health', (req, res) => res.json({ ok: true, version: VERSION }));

app.get('/status', (req, res) => {
  const s = settings.get();
  const t = settings.readTuned();
  const routing = {};
  for (const task of settings.TASKS) routing[task] = router.wantedProvider(task);
  routing.review = router.wantedProvider('review');
  res.json({
    version: VERSION,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    profile: s.profile,
    allLocal: s.allLocal,
    claudeEnabled: s.claudeEnabled === true,
    routing,
    routingSettings: s.routing,
    whisper: whisper.state,
    tts: tts.state,
    claude: { ...claude.state, usable: s.claudeEnabled === true && claude.usable(), model: s.claude.model || 'default' },
    lmstudio: { ...router.localStatus(), mismatch: lm.state.mismatch, tokPerSec: lm.state.lastTokPerSec, idleUnloadMinutes: s.lmstudio.idleUnloadMinutes, baseUrl: s.lmstudio.baseUrl },
    resources: resources.state,
    ffmpeg: path.isAbsolute(media.ffmpeg()) ? media.ffmpeg() : null,
    autotune: {
      running: autotune.running, lastRunAt: autotune.lastRunAt, error: autotune.error, log: autotune.log.slice(-30),
      tuned: t && { profile: t.profile, tunedAt: t.tunedAt, whisper: t.whisper, gemma: t.gemma, after: t.after, reserve: t.reserve, warnings: t.warnings || [] },
    },
  });
});

app.get('/settings', (req, res) => res.json(settings.get()));

app.post('/settings', wrap(async (req, res) => {
  const prev = settings.get();
  const next = settings.update(req.body || {});
  if (next.claudeEnabled === true && next.claude.command !== prev.claude.command) claude.check();
  if (next.profile !== prev.profile) {
    log.info(`profile ${prev.profile} -> ${next.profile}`);
    resources.applyProfile(next.profile);
    const prevModel = whisper.state.model;
    runAutotune({ profile: next.profile, profileChange: true }).then(async (result) => {
      await applyTuned(prevModel);
      if (next.profile !== 'economy' && settings.get().profile === next.profile) {
        await lm.refresh();
        if (result?.gemma?.reason === 'loaded_externally') log.info(lm.externalUnloadMessage);
        if (lm.state.mismatch || !lm.state.loaded) await lm.load({ force: !!lm.state.mismatch });
      }
    }).catch((e) => log.warn(e.message));
  }
  res.json(next);
}));

app.post('/transcribe', wrap(async (req, res) => {
  const audio = req.body;
  if (!Buffer.isBuffer(audio) || audio.length < 1000) throw bad('Пустое аудио');
  const source = req.query.source === 'tab' ? 'tab' : 'mic';
  const videoId = String(req.query.videoId || '');
  const prompt = req.query.prompt ? String(req.query.prompt).slice(0, 400) : undefined;
  const language = ['ru', 'en'].includes(req.query.lang) ? req.query.lang : null;
  try {
    const r = await whisper.transcribe(audio, { source, prompt, language });
    log.debug(`transcribe ${source} ${r.duration}s -> [${r.language}] ${r.text.slice(0, 80)} (${r.elapsed_s}s)`);
    res.json({ ...r, videoId });
  } catch (e) {
    if (e.code === 'busy') return res.status(429).json({ error: e.message, skipped: true });
    throw e;
  }
}));

function langPair(body) {
  const nativeLang = body.nativeLang === 'en' ? 'en' : 'ru';
  const targetLang = body.targetLang === 'ru' ? 'ru' : body.targetLang === 'en' ? 'en' : nativeLang === 'ru' ? 'en' : 'ru';
  return { nativeLang, targetLang };
}

function maybeSummarize(body) {
  const older = body.context && body.context.older;
  if (!Array.isArray(older) || older.length < 15) return;
  router
    .summarize({ videoId: body.videoId, lines: older, videoLang: body.context.videoLang, nativeLang: body.nativeLang })
    .then((r) => r.provider && log.info(`summary updated by ${r.provider}`))
    .catch((e) => log.warn('summarize: ' + e.message));
}

for (const task of ['chat', 'review']) {
  app.post('/' + task, wrap(async (req, res) => {
    const b = req.body || {};
    if (!b.message || !String(b.message).trim()) throw bad('Пустое сообщение');
    const body = { ...b, ...langPair(b), videoId: b.videoId || 'default', message: String(b.message).slice(0, 4000), signal: req.modelSignal };
    const out = await router[task](body);
    log.info(`${task} [${out.provider}${out.fallback ? ', ' + out.fallback : ''}] ${out.ms} ms: ${out.show.slice(0, 80)}`);
    res.json({ ...out, localStatus: router.localStatus() });
    if (task === 'chat') maybeSummarize(body);
  }));
}

// Task 12: stateless conversation. The client keeps the history; nothing is stored, logs carry no text.
app.post('/conversation', wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.message !== 'string' || !b.message.trim()) throw bad('Пустое сообщение');
  if (b.history !== undefined && !Array.isArray(b.history)) throw bad('history');
  const markId = b.markId == null ? null : Number(b.markId);
  const scene = conversationCore.loadScene({ markId, latest: b.scene === true });
  const out = await router.converse({ message: b.message, history: b.history, scene, signal: req.modelSignal });
  log.info(`conversation ${out.ms} ms, in ${b.message.length} chars, out ${out.reply.length} chars, scene ${scene ? 'yes' : 'no'}`);
  res.json({ reply: out.reply, ms: out.ms });
}));

app.post('/proactive', wrap(async (req, res) => {
  if (!settings.get().features.proactive) return res.json({ skipped: true });
  const b = req.body || {};
  const body = { ...b, ...langPair(b), videoId: b.videoId || 'default', signal: req.modelSignal };
  const out = await router.proactive(body);
  log.info(`proactive [${out.provider}] ${out.ms} ms: ${out.show.slice(0, 80)}`);
  res.json({ ...out, localStatus: router.localStatus() });
}));

app.post('/tts', wrap(async (req, res) => {
  const b = req.body || {};
  const segments = b.segments || b.text;
  if (!segments || (Array.isArray(segments) && !segments.length)) throw bad('Нет текста для озвучки');
  // the learnt language is spoken a bit slower for lower listening levels, on top of the user's speed setting
  const { targetLang } = langPair(b);
  const rates = {};
  const off = b.adapt !== false ? adapt.ttsRateOffset(targetLang) : 0;
  if (off) rates[targetLang] = Math.max(-50, (Number(b.rate ?? settings.get().tts.rate) || 0) + off);
  const out = await tts.synthesize(segments, { voices: b.voices, rate: b.rate, rates, engine: b.engine, nativeLang: b.nativeLang });
  res.json(out);
}));

app.get('/voices', wrap(async (req, res) => res.json({ voices: await tts.voices() })));

app.post('/translate', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.text) throw bad('Нет текста');
  const t0 = Date.now();
  const r = await router.translate({ text: String(b.text).slice(0, 2000), from: b.from, to: b.to, signal: req.modelSignal });
  res.json({ text: r.result, provider: r.provider, fallback: r.fallback, ms: Date.now() - t0, localStatus: router.localStatus() });
  if (b.track !== false) {
    try {
      passive.recordTranslate(langPair(b).targetLang, { text: b.text, lang: b.from || detectLang(String(b.text)) });
    } catch (e) {
      log.warn('passive translate: ' + e.message);
    }
  }
}));

// Look-ahead recognition from the player's buffered audio (see stream-asr.js).
app.post('/stream/push', wrap(async (req, res) => res.json(await streamAsr.push(req.body || {}))));
app.post('/stream/tick', wrap(async (req, res) => res.json(streamAsr.tick(req.body || {}))));
app.post('/stream/stop', wrap(async (req, res) => res.json(streamAsr.stop(req.body || {}))));

// Bilingual transcript pane: a batch of subtitle lines at once. Not counted as the learner asking
// for a translation. Cached, since the pane asks again after a panel reload or a rewind.
const lineCache = new Map();
const sentenceCache = new Map();
let translationCacheGeneration = 0;
app.post('/translate/lines', wrap(async (req, res) => {
  const b = req.body || {};
  const from = b.from === 'ru' ? 'ru' : 'en';
  const to = b.to === 'en' ? 'en' : 'ru';
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 30).map((l) => String(l || '').slice(0, 400));
  if (!lines.length) throw bad('Нет строк');
  const key = (l) => `${from}>${to}|${l}`;
  const out = lines.map((l) => lineCache.get(key(l)) || '');
  const first = lines.findIndex((l, i) => !out[i] && l.trim());
  let provider = 'cache';
  let fallback = null;
  const unsure = [];
  if (first !== -1) {
    const last = lines.findLastIndex((l, i) => !out[i] && l.trim());
    const readContext = (value) => (Array.isArray(value) ? value : [])
      .filter((l) => typeof l === 'string' && l.trim()).map((l) => l.slice(0, 400));
    const before = [
      ...readContext(b.before),
      ...lines.slice(0, first).filter((_, i) => out[i]),
    ].slice(-2);
    const after = [
      ...lines.slice(last + 1).filter((_, i) => out[last + 1 + i]),
      ...readContext(b.after),
    ].slice(0, 2);
    const generation = translationCacheGeneration;
    const r = await router.translateLines({
      lines: lines.slice(first, last + 1), before, after, known: out.slice(first, last + 1), from, to, signal: req.modelSignal,
    });
    ({ provider, fallback } = r);
    const rejected = new Set(r.unsure);
    r.result.forEach((translation, i) => {
      const index = first + i;
      if (out[index] || !lines[index].trim()) return;
      out[index] = translation;
      if (rejected.has(i)) unsure.push(index);
      else if (translation && generation === translationCacheGeneration) lineCache.set(key(lines[index]), translation);
    });
    while (lineCache.size > 5000) lineCache.delete(lineCache.keys().next().value);
  }
  if (!req.modelSignal.aborted) res.json({ lines: out, provider, fallback, unsure });
}));

app.post('/translate/sentence', wrap(async (req, res) => {
  const b = req.body || {};
  const { text, videoId } = b;
  if (typeof videoId !== 'string' || !videoId.trim()) throw bad('Нет ID видео');
  if (typeof text !== 'string' || !text.trim() || text.length > 600) throw bad('Нужно от 1 до 600 символов текста');
  const from = b.from === 'ru' ? 'ru' : 'en';
  const to = b.to === 'en' ? 'en' : 'ru';
  const key = `${videoId}|${from}>${to}|${text}`;
  if (sentenceCache.has(key)) {
    return res.json({ translation: sentenceCache.get(key), provider: 'cache', fallback: null, cached: true, unsure: false });
  }

  const generation = translationCacheGeneration;
  const contextText = (value) => typeof value === 'string' ? value.trim().slice(0, 600) : '';
  const before = (Array.isArray(b.before) ? b.before : [])
    .map((line) => ({ text: contextText(line?.text), translation: contextText(line?.translation) }))
    .filter((line) => line.text && line.translation).slice(-2);
  const after = (Array.isArray(b.after) ? b.after : []).map(contextText).filter(Boolean).slice(0, 1);
  const { result: translation, provider, fallback, unsure } = await router.translateSentence({
    text, from, to, title: contextText(b.title), channel: contextText(b.channel), before, after, signal: req.modelSignal,
  });
  if (req.modelSignal.aborted) return;
  if (translation && !unsure && generation === translationCacheGeneration) {
    sentenceCache.set(key, translation);
    if (sentenceCache.size > 3000) sentenceCache.delete(sentenceCache.keys().next().value);
  }
  res.json({ translation, provider, fallback, cached: false, unsure });
}));

app.post('/translate/reset', (req, res) => {
  const lines = lineCache.size;
  const sentences = sentenceCache.size;
  translationCacheGeneration++;
  lineCache.clear();
  sentenceCache.clear();
  res.json({ ok: true, lines, sentences });
});

app.post('/dictionary', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.word) throw bad('Нет слова');
  const word = String(b.word);
  const pair = langPair(b);
  if (b.save !== false) {
    try {
      marks.saveMark({ ...b, kind: 'word', term: word, text: b.context, lang: b.lang || pair.targetLang });
    } catch (e) {
      log.warn('dictionary mark: ' + e.message);
    }
  }
  const r = await router.dictionary({ word: word.slice(0, 60), context: b.context, ...pair, signal: req.modelSignal });
  if (b.save !== false && r.result) {
    vocab.add({ word: b.word, ...r.result }, { videoId: b.videoId, title: b.title, context: b.context });
  }
  res.json({ ...r.result, provider: r.provider, fallback: r.fallback });
  if (b.save !== false) {
    try {
      passive.recordLookup(pair.targetLang, { word, lang: detectLang(word) });
    } catch (e) {
      log.warn('passive lookup: ' + e.message);
    }
  }
}));

app.get('/vocab', (req, res) => {
  res.json({ items: vocab.list({ limit: Math.min(200, Number(req.query.limit) || 50), videoId: req.query.videoId || undefined }) });
});

app.post('/cleanup', wrap(async (req, res) => {
  const lines = (req.body && req.body.lines) || [];
  if (!lines.length) return res.json({ lines: [] });
  const r = await router.cleanup({ lines: lines.slice(0, 40), signal: req.modelSignal });
  res.json({ lines: r.result, provider: r.provider, fallback: r.fallback });
}));

app.post('/segment', wrap(async (req, res) => {
  const r = await router.segment({ text: String((req.body && req.body.text) || ''), ...langPair(req.body || {}), signal: req.modelSignal });
  res.json({ segments: r.result, provider: r.provider, fallback: r.fallback });
}));

app.post('/summarize', wrap(async (req, res) => {
  const b = req.body || {};
  const r = await router.summarize({ videoId: b.videoId || 'default', lines: b.lines || [], ...langPair(b), signal: req.modelSignal });
  res.json({ summary: r.result, provider: r.provider, info: router.videoInfo(b.videoId || 'default') });
}));

app.post('/reset', wrap(async (req, res) => {
  const videoId = (req.body && req.body.videoId) || 'default';
  const had = router.reset(videoId);
  log.info(`reset ${videoId} (had session: ${had})`);
  res.json({ ok: true, hadSession: had });
}));

app.post('/autotune', wrap(async (req, res) => {
  if (autotune.running) return res.status(409).json({ error: 'Автонастройка уже идёт' });
  const prevModel = whisper.state.model;
  runAutotune({ force: req.body && req.body.force !== false, profile: req.body && req.body.profile }).then(async () => {
    await applyTuned(prevModel);
    await ensureGemma();
  });
  res.json({ started: true });
}));

// Panel answered "yes" to "Gemma is loaded with other parameters — reload?"
app.post('/lmstudio/apply', wrap(async (req, res) => {
  await lm.load({ force: true, explicit: true });
  res.json({ ok: true, lmstudio: router.localStatus() });
}));

app.post('/diag/client', (req, res) => {
  diag.client(req.body || {});
  res.json({ ok: true });
});

app.post('/diag/mark-late-text', (req, res) => {
  const { clientId, mark, reason, source } = req.body || {};
  if (typeof clientId !== 'string' || !/^[\w-]{1,128}$/.test(clientId) ||
      !['none', 'asr'].includes(mark) ||
      !['ok', 'no_track', 'empty', 'no_cue', 'changed', 'timeout', 'wrong_lang', 'flag_off'].includes(reason) ||
      !['reuse', 'direct', 'player', 'none'].includes(source)) return res.sendStatus(400);
  diag.record('mark-late-text', { clientId, mark, reason, source });
  res.sendStatus(204);
});

app.post('/lmstudio/unload', wrap(async (req, res) => res.json({ ok: await lm.unload({ explicit: true }) })));

app.use((req, res) => res.status(404).json({ error: `Нет такого метода: ${req.method} ${req.path}` }));

// ---------- startup ----------
async function main() {
  try {
    os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {}
  const s = settings.get();
  log.info(`Subtitle Tutor server ${VERSION}, Node ${process.version}, python: ${settings.pythonPath()}`);
  if (s.claudeEnabled === true) claude.check();
  diag.record('start', {
    version: VERSION, node: process.version, profile: s.profile,
    whisper: whisper.effectiveParams().model, gemmaMatch: s.lmstudio.modelMatch,
    monitor: s.monitor, idleUnloadMinutes: s.lmstudio.idleUnloadMinutes, ramTotalGb: Math.round(os.totalmem() / 1024 ** 3),
  });

  const port = process.env.ST_PORT ? Number(process.env.ST_PORT) : s.server.port;
  const server = app.listen(port, '127.0.0.1', () => log.info(`listening on http://127.0.0.1:${server.address().port}`));
  server.on('error', (e) => {
    log.error(e.code === 'EADDRINUSE' ? `Порт ${port} занят — сервер уже запущен?` : e.message);
    process.exit(1);
  });

  tts.start().catch((e) => log.error('TTS: ' + e.message));
  if (process.env.ST_SKIP_AUTOTUNE !== '1') {
    const quick = await runAutotune({ quick: true });
    if (quick && quick.needsTuning) {
      log.info('first start / hardware changed: running full autotune before loading Whisper');
      await runAutotune({});
    }
  }
  whisper.start(settings.get().profile === 'economy' ? s.whisper.degradedModel : undefined);
  await ensureGemma();
  resources.start();
  diag.start();
  learning.startBackground();
  // the server has nothing more to say until the extension connects: make that obvious
  log.info('========================================================================');
  log.info('Сервер готов и ждёт расширение. Не закрывайте это окно.');
  log.info('Дальше: Chrome → значок Subtitle Tutor на панели расширений → откроется боковая панель.');
  log.info('Расширение ещё не загружено? chrome://extensions → Режим разработчика → Загрузить распакованное → папка extension');
  log.info('========================================================================');
}

function createShutdown({
  exit = (code) => process.exit(code),
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  let shuttingDown = false;
  return async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    let exited = false;
    const finish = () => {
      if (exited) return;
      exited = true;
      exit(0);
    };
    const deadline = schedule(() => {
      log.warn('shutdown timed out after 4500 ms');
      finish();
    }, 4500);
    log.info(`shutting down (${reason})`);
    try {
      for (const stop of [whisper.stop, tts.stop, resources.stop, () => diag.record('stop'), diag.stop]) {
        try {
          stop();
        } catch (e) {
          log.warn('shutdown cleanup failed', e);
        }
      }
      const result = await lm.unloadOwned({ timeoutMs: 3000 });
      if (exited) return;
      log[result.failed.length ? 'warn' : 'info']('shutdown model unload result', result);
    } catch (e) {
      log.warn('shutdown model unload failed', e);
    } finally {
      cancel(deadline);
      finish();
    }
  };
}

function registerShutdownHandlers(shutdown, target = process) {
  for (const reason of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK', 'disconnect']) {
    target.on(reason, () => shutdown(reason));
  }
}

if (require.main === module) {
  registerShutdownHandlers(createShutdown());
  main().catch((e) => {
    log.error(e);
    process.exit(1);
  });
}

module.exports = { app, createShutdown, registerShutdownHandlers };
