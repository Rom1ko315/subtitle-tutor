'use strict';
// /local/* routes: local video files (player page in the extension and file:// tabs).
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../settings');
const { fingerprint } = require('./fingerprint');
const media = require('./media');
const subs = require('./subtitles');
const job = require('./transcribe-job');
const picker = require('./picker');
const log = require('../log').logger('local');

const REG_FILE = path.join(require('../paths').dataDir(), 'files.json');
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']);
// Media URLs carry this token: other web pages cannot read local files through the server.
const TOKEN = crypto.randomBytes(16).toString('hex');

let registry = {}; // hash -> {path, name, size, mtimeMs, openedAt}
try {
  registry = JSON.parse(fs.readFileSync(REG_FILE, 'utf8'));
} catch {}
function saveRegistry() {
  fs.writeFile(REG_FILE, JSON.stringify(registry, null, 1), () => {});
}
const probes = new Map(); // hash -> info

const router = express.Router();
const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    log.error(`${req.method} ${req.path}: ${e.message}`);
    if (!res.headersSent) res.status(e.status || 500).json({ error: e.message });
  });
const fail = (status, msg) => Object.assign(new Error(msg), { status });

function entry(hash) {
  const e = registry[hash];
  if (!e || !fs.existsSync(e.path)) throw fail(404, 'Файл не найден — откройте его заново');
  return e;
}
function checkToken(req) {
  if (req.query.k !== TOKEN) throw fail(403, 'bad token');
}

async function infoFor(hash) {
  const e = entry(hash);
  if (!probes.has(hash)) probes.set(hash, await media.probe(e.path));
  return { e, info: probes.get(hash) };
}

async function openPath(p) {
  p = path.resolve(String(p || ''));
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw fail(404, `Файл не найден: ${p}`);
  const st = fs.statSync(p);
  // Reuse the fingerprint when the same file (path+size+mtime) was opened before.
  let hash = Object.keys(registry).find((h) => registry[h].path === p && registry[h].size === st.size && registry[h].mtimeMs === st.mtimeMs);
  if (!hash) hash = (await fingerprint(p)).hash;
  registry[hash] = { path: p, name: path.basename(p), size: st.size, mtimeMs: st.mtimeMs, openedAt: new Date().toISOString() };
  saveRegistry();
  if (!probes.has(hash)) probes.set(hash, await media.probe(p));
  const info = probes.get(hash);
  const sidecars = subs.findSidecars(p).map((s, i) => ({ n: i, name: s.name, lang: s.lang }));
  const t = job.status(hash, 0);
  log.info(`open ${path.basename(p)} -> ${hash} (${info.playback.mode}${info.playback.reason ? ': ' + info.playback.reason : ''})`);
  return {
    hash, path: p, name: path.basename(p), size: st.size, token: TOKEN,
    duration: info.duration, container: info.container, video: info.video, audio: info.audio,
    playback: info.playback,
    subtitles: { sidecar: sidecars, embedded: info.subtitles },
    transcript: { status: t.status, progress: t.progress },
  };
}

// ---------------- routes ----------------
router.get('/tools', wrap(async (req, res) => res.json(await media.toolsAvailable())));

router.post('/pick', wrap(async (req, res) => {
  const kind = (req.body && req.body.kind) || 'video';
  const last = Object.values(registry).sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || ''))[0];
  const p = await picker.pick(kind, last ? path.dirname(last.path) : '');
  if (!p) return res.json({ cancelled: true });
  if (kind === 'subtitles') return res.json({ path: p, ...subs.loadFile(p), name: path.basename(p) });
  res.json(await openPath(p));
}));

router.post('/open', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.hash && !b.path) return res.json(await openPath(entry(b.hash).path));
  res.json(await openPath(b.path));
}));

// Drag & drop gives the browser a File without a path: find it on disk by name + size + fingerprint.
router.post('/locate', wrap(async (req, res) => {
  const { name, size, hash } = req.body || {};
  if (registry[hash] && fs.existsSync(registry[hash].path)) return res.json(await openPath(registry[hash].path));
  const home = os.homedir();
  const dirs = new Set([
    ...((settings.get().local || {}).searchDirs || []),
    ...Object.values(registry).map((e) => path.dirname(e.path)),
    path.join(home, 'Downloads'), path.join(home, 'Videos'), path.join(home, 'Desktop'), path.join(home, 'Documents'),
  ]);
  const deadline = Date.now() + 8000;
  const lname = String(name || '').toLowerCase();
  const found = [];
  const walk = (dir, depth) => {
    if (Date.now() > deadline || depth > 4) return;
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of list) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (!d.name.startsWith('.') && !/^(node_modules|AppData|\$Recycle\.Bin)$/i.test(d.name)) walk(p, depth + 1);
      } else if (d.name.toLowerCase() === lname) {
        try {
          if (fs.statSync(p).size === size) found.push(p);
        } catch {}
      }
    }
  };
  for (const d of dirs) if (fs.existsSync(d)) walk(d, 0);
  for (const p of found) {
    if ((await fingerprint(p)).hash === hash) return res.json(await openPath(p));
  }
  res.status(404).json({ error: 'Файл не найден на диске — используйте «Открыть файл»', notFound: true });
}));

router.get('/media/:hash', wrap(async (req, res) => {
  checkToken(req);
  media.serveFile(entry(req.params.hash).path, req, res);
}));

router.get('/seek/:hash', wrap(async (req, res) => {
  const { e, info } = await infoFor(req.params.hash);
  const t = Math.max(0, Math.min(Number(req.query.t) || 0, info.duration));
  const start = info.playback.videoCopy ? await media.keyframeBefore(e.path, t) : t;
  res.json({ start, t });
}));

router.get('/stream/:hash', wrap(async (req, res) => {
  checkToken(req);
  const { e, info } = await infoFor(req.params.hash);
  await media.stream(e.path, info, { start: Math.max(0, Number(req.query.t) || 0), audioIdx: Number(req.query.audio) || 0 }, req, res);
}));

router.get('/subtitles/:hash', wrap(async (req, res) => {
  const { e, info } = await infoFor(req.params.hash);
  const n = Number(req.query.n) || 0;
  let r;
  if (req.query.kind === 'embedded') {
    const s = info.subtitles[n];
    if (!s) throw fail(404, 'Нет такой дорожки субтитров');
    if (!s.text) throw fail(422, `Субтитры ${s.codec} — картинки, текст из них не извлечь`);
    const cache = path.join(job.DIR, `${req.params.hash}.subs${n}.json`);
    if (fs.existsSync(cache)) r = JSON.parse(fs.readFileSync(cache, 'utf8'));
    else {
      r = await subs.extractEmbedded(e.path, n);
      fs.writeFileSync(cache, JSON.stringify(r));
    }
    r.lang = s.lang || r.lang;
  } else {
    const s = subs.findSidecars(e.path)[n];
    if (!s) throw fail(404, 'Нет такого файла субтитров');
    r = subs.loadFile(s.file);
    r.lang = s.lang || r.lang;
  }
  res.json({ ...r, count: r.cues.length });
}));

router.post('/subtitles/parse', express.raw({ type: () => true, limit: '20mb' }), wrap(async (req, res) => {
  const cues = subs.parse(subs.decodeText(req.body), String(req.query.name || ''));
  res.json({ cues, lang: subs.detectLang(cues), count: cues.length });
}));

router.post('/transcribe/:hash', wrap(async (req, res) => {
  const { e, info } = await infoFor(req.params.hash);
  if (!info.audio.length) throw fail(422, 'В файле нет звука');
  const audio = Math.min(Number((req.body && req.body.audio) || 0), info.audio.length - 1);
  const r = job.start({ hash: req.params.hash, file: e.path, name: e.name, duration: info.duration, audio, from: Number(req.body && req.body.from) || 0 });
  const { segments, ...rest } = r;
  res.json({ ...rest, segmentsCount: segments.length });
}));

router.post('/transcribe/:hash/cancel', (req, res) => {
  job.cancel(req.params.hash);
  res.json({ ok: true, ...job.status(req.params.hash, Number((req.body && req.body.audio) || 0)), segments: undefined });
});

router.get('/transcript/:hash', wrap(async (req, res) => {
  const st = job.status(req.params.hash, Number(req.query.audio) || 0);
  const since = Number(req.query.since) || 0; // number of segments the client already has
  res.json({ ...st, total: st.segments.length, segments: since ? st.segments.slice(since) : st.segments, since });
}));

router.get('/recent', (req, res) => {
  const list = Object.entries(registry)
    .map(([hash, e]) => ({ hash, ...e, exists: fs.existsSync(e.path), transcript: job.status(hash, 0).status }))
    .sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || ''))
    .slice(0, 30)
    .map(({ path: p, ...rest }) => ({ ...rest, path: p }));
  res.json({ files: list });
});

function isVideoPath(p) {
  return VIDEO_EXT.has(path.extname(p).toLowerCase());
}

module.exports = { router, openPath, isVideoPath, TOKEN };
