'use strict';
// Timeline of the usage diagnostics (logs/diag-*.jsonl, written by diag.js).
//   node diag-report.js                  today (or the latest day with data), 5-minute rows
//   node diag-report.js 2026-12-07       one day; several days may be listed
//   node diag-report.js --all --step 1   every day kept, one row per minute
// Rows: free RAM (min), memory of Chrome / LM Studio (llama-server) / Whisper (max, private GB),
// free VRAM (min), the largest tab JS heap (h = the tab was hidden), mode and local requests.
const fs = require('fs');
const path = require('path');

const pad = (n) => String(n).padStart(2, '0');
const fmt = (x) => (x == null ? '—' : x.toFixed(1));

function clock(t, tz) {
  const d = new Date(t);
  return tz === 'UTC'
    ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
    : `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function mergeReq(into, req) {
  for (const [task, r] of Object.entries(req || {})) {
    const a = (into[task] ||= { n: 0, fail: 0, codes: {} });
    a.n += r.n;
    a.fail += r.fail;
    for (const [c, k] of Object.entries(r.codes || {})) a.codes[c] = (a.codes[c] || 0) + k;
  }
  return into;
}
function reqText(req) {
  return Object.entries(req)
    .map(([task, a]) => {
      const codes = Object.entries(a.codes).map(([c, k]) => `${c} ${k}`).join(', ');
      return a.fail ? `${task} ${a.fail}/${a.n} fail (${codes})` : `${task} ${a.n}`;
    })
    .join('; ');
}

function eventText(l) {
  switch (l.type) {
    case 'start': return `server start (whisper ${l.whisper}, gemma ${l.gemmaMatch}, profile ${l.profile})`;
    case 'stop': return 'server stop';
    case 'degraded': return l.on ? `degraded ON (${l.reason}${l.gemmaLoaded == null ? '' : '; Gemma loaded: ' + l.gemmaLoaded})` : `degraded OFF (free RAM ${fmt(l.freeRamGb)} GB)`;
    case 'gemma':
      if (l.action === 'load') return `Gemma loaded in ${l.sec} s [${l.args}], free RAM ${fmt(l.freeRamGbBefore)} -> ${fmt(l.freeRamGb)} GB`;
      if (l.action === 'unload') return `Gemma unloaded, free RAM ${fmt(l.freeRamGb)} GB`;
      return `Gemma load FAILED: ${l.error}`;
    case 'local_error': return `local error: ${l.task} ${l.code} (free RAM ${fmt(l.freeRamGb)} GB)`;
    default: return null;
  }
}

function render(lines, { step = 5, tz } = {}) {
  lines = lines.filter((l) => l && l.t).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const out = [];
  const head = 'time        freeRAM  Chrome (top tab proc)  LMStudio  Whisper  freeVRAM  tabHeapMB  mode      requests';
  out.push(head, '-'.repeat(head.length));

  const bucketOf = (t) => Math.floor(Date.parse(t) / (step * 60000));
  let row = null;
  const flush = () => {
    if (!row) return;
    const chrome = row.chrome == null ? '—' : `${fmt(row.chrome)} (${fmt(row.topRenderer)})`;
    const heap = row.heap == null ? '—' : `${Math.round(row.heap)}${row.heapHidden ? 'h' : ''}`;
    const mode = `${row.degraded ? 'DEGR' : 'ok'}${row.gemma ? '+G' : ''}`;
    out.push([
      clock(row.t, tz).padEnd(10), fmt(row.free).padStart(7), chrome.padStart(22), fmt(row.llama).padStart(9),
      fmt(row.whisper).padStart(8), fmt(row.vram).padStart(9), heap.padStart(10), '  ' + mode.padEnd(8), reqText(row.req),
    ].join('  '));
    row = null;
  };
  const max = (a, b) => (b == null ? a : a == null ? b : Math.max(a, b));
  const min = (a, b) => (b == null ? a : a == null ? b : Math.min(a, b));

  const peaks = { free: null, freeAt: null, chrome: null, chromeAt: null, llama: null, heap: null };
  const totalReq = {};
  const tabs = new Map();

  for (const l of lines) {
    const ev = eventText(l);
    if (ev) {
      flush();
      out.push(`${clock(l.t, tz)} ! ${ev}`);
      continue;
    }
    if (l.type !== 'sample' && l.type !== 'client') continue;
    if (row && bucketOf(l.t) !== row.bucket) flush();
    row ||= { bucket: bucketOf(l.t), t: l.t, req: {} };
    if (l.type === 'client') {
      if (l.heapMb != null && (row.heap == null || l.heapMb > row.heap)) {
        row.heap = l.heapMb;
        row.heapHidden = !!l.hidden;
      }
      const key = `${l.source || 'tab'} ${l.tabId ?? '?'} ${l.host || ''}`.trim();
      const tab = tabs.get(key) || { n: 0, hidden: 0, heapMax: null, first: null, last: null, mseKbMax: null, pendingMax: null };
      tab.n++;
      if (l.hidden) tab.hidden++;
      tab.heapMax = max(tab.heapMax, l.heapMb);
      tab.first ??= l.heapMb;
      tab.last = l.heapMb ?? tab.last;
      tab.mseKbMax = max(tab.mseKbMax, l.mseKb);
      tab.pendingMax = max(tab.pendingMax, l.asrPending);
      tabs.set(key, tab);
      continue;
    }
    const p = l.procs || {};
    row.free = min(row.free, l.ram?.freeGb);
    row.chrome = max(row.chrome, p.chrome?.privGb);
    row.topRenderer = max(row.topRenderer, p.chrome?.topRendererGb?.[0]);
    row.llama = max(row.llama, p.llama?.privGb);
    row.whisper = max(row.whisper, p.whisper?.privGb);
    row.vram = min(row.vram, l.vram?.freeGb);
    row.degraded ||= l.degraded;
    row.gemma = !!l.gemma?.loaded;
    mergeReq(row.req, l.req);
    mergeReq(totalReq, l.req);
    if (l.ram && (peaks.free == null || l.ram.freeGb < peaks.free)) [peaks.free, peaks.freeAt] = [l.ram.freeGb, l.t];
    if (p.chrome && (peaks.chrome == null || p.chrome.privGb > peaks.chrome)) [peaks.chrome, peaks.chromeAt] = [p.chrome.privGb, l.t];
    peaks.llama = max(peaks.llama, p.llama?.privGb);
  }
  flush();

  out.push('', 'Summary:');
  out.push(`  min free RAM ${fmt(peaks.free)} GB${peaks.freeAt ? ' at ' + clock(peaks.freeAt, tz) : ''}`);
  out.push(`  max Chrome ${fmt(peaks.chrome)} GB${peaks.chromeAt ? ' at ' + clock(peaks.chromeAt, tz) : ''}; max LM Studio ${fmt(peaks.llama)} GB`);
  out.push(`  requests: ${reqText(totalReq) || 'none'}`);
  for (const [key, tab] of tabs) {
    const hidden = tab.hidden ? `, hidden in ${Math.round((tab.hidden / tab.n) * 100)}% of heartbeats` : '';
    const extra = [tab.mseKbMax != null ? `audio buffer max ${Math.round(tab.mseKbMax)} KB` : '', tab.pendingMax ? `ASR queue max ${tab.pendingMax}` : ''].filter(Boolean).join(', ');
    out.push(`  ${key}: heap max ${Math.round(tab.heapMax ?? 0)} MB (first ${Math.round(tab.first ?? 0)}, last ${Math.round(tab.last ?? 0)})${hidden}${extra ? '; ' + extra : ''}`);
  }
  return out.join('\n');
}

function readDay(dir, day) {
  const file = path.join(dir, `diag-${day}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

function main(argv) {
  const dir = require('./paths').logsDir();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^diag-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort() : [];
  const allDays = files.map((f) => f.slice(5, 15));
  const stepAt = argv.indexOf('--step');
  const step = stepAt >= 0 ? Math.max(1, Number(argv[stepAt + 1]) || 5) : 5;
  let days = argv.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  if (argv.includes('--all')) days = allDays;
  if (!days.length) days = allDays.slice(-1);
  if (!days.length) {
    console.log(`No diagnostics yet in ${dir}`);
    return;
  }
  for (const day of days) {
    const lines = readDay(dir, day);
    console.log(`=== ${day}: ${lines.length} records ===`);
    console.log(render(lines, { step }));
    console.log('');
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { render, readDay };
