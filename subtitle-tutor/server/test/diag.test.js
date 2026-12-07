'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const childProcess = require('node:child_process');
const { before, after, test, mock } = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-diag-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const spawn = mock.method(childProcess, 'spawn');
const { app } = require('../server');
spawn.mock.restore();
const lm = require('../lmstudio');
const router = require('../router');
const resources = require('../resources');
const diag = require('../diag');
const report = require('../diag-report');
const store = require('../learning/db');

let server;
let url;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function readLines(day = diag.dayOf(new Date())) {
  const file = path.join(process.env.ST_LOG_DIR, `diag-${day}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('low memory does not block a model that is already loaded', () => {
  const saved = { degraded: resources.state.degraded, loaded: lm.state.loaded, reachable: lm.state.reachable };
  try {
    resources.state.degraded = true;
    lm.state.reachable = true;
    lm.state.loaded = true;
    assert.equal(resources.guard(), null);
    assert.equal(router.localStatus().blocked, null);

    lm.state.loaded = false;
    assert.equal(resources.guard(), 'low_memory');
    assert.equal(router.localStatus().blocked, 'low_memory');
  } finally {
    resources.state.degraded = saved.degraded;
    lm.state.loaded = saved.loaded;
    lm.state.reachable = saved.reachable;
  }
});

test('process list is grouped without command lines', () => {
  const GB = 1024 ** 3;
  const groups = diag.groupProcesses([
    { ProcessId: 1, Name: 'chrome.exe', WorkingSetSize: 0.5 * GB, PrivatePageCount: 0.4 * GB, CommandLine: '"chrome.exe" --flag' },
    { ProcessId: 2, Name: 'chrome.exe', WorkingSetSize: 3 * GB, PrivatePageCount: 6 * GB, CommandLine: 'chrome.exe --type=renderer --x' },
    { ProcessId: 3, Name: 'chrome.exe', WorkingSetSize: 1 * GB, PrivatePageCount: 1 * GB, CommandLine: 'chrome.exe --type=renderer --extension-process' },
    { ProcessId: 4, Name: 'chrome.exe', WorkingSetSize: 1 * GB, PrivatePageCount: 2 * GB, CommandLine: 'chrome.exe --type=gpu-process' },
    { ProcessId: 5, Name: 'llama-server.exe', WorkingSetSize: 10 * GB, PrivatePageCount: 13.5 * GB, CommandLine: 'llama-server.exe --api-key SECRET' },
    { ProcessId: 6, Name: 'python.exe', WorkingSetSize: 0.7 * GB, PrivatePageCount: 2.8 * GB, CommandLine: 'python.exe whisper_worker.py' },
    { ProcessId: 7, Name: 'python.exe', WorkingSetSize: 0.1 * GB, PrivatePageCount: 0.1 * GB, CommandLine: 'python.exe tts_worker.py' },
    { ProcessId: 8, Name: 'python.exe', WorkingSetSize: 5 * GB, PrivatePageCount: 5 * GB, CommandLine: 'python.exe other.py' },
  ]);
  assert.equal(groups.chrome.n, 4);
  assert.equal(groups.chrome.privGb, 9.4);
  assert.deepEqual(groups.chrome.byType, { browser: 0.4, renderer: 6, extension: 1, gpu: 2 });
  assert.deepEqual(groups.chrome.topRendererGb, [6]);
  assert.deepEqual(groups.llama, { n: 1, privGb: 13.5, wsGb: 10 });
  assert.equal(groups.whisper.privGb, 2.8);
  assert.equal(groups.tts.privGb, 0.1);
  assert.equal(groups.other, undefined);
  assert.doesNotMatch(JSON.stringify(groups), /SECRET|--type/);
});

test('records go to a daily JSON lines file and old days are pruned', () => {
  diag.record('test', { a: 1 });
  const lines = readLines();
  assert.equal(lines.at(-1).type, 'test');
  assert.equal(lines.at(-1).a, 1);
  assert.ok(Date.parse(lines.at(-1).t));

  const old = path.join(process.env.ST_LOG_DIR, 'diag-2000-01-01.jsonl');
  fs.writeFileSync(old, '{}\n');
  diag.prune(new Date());
  assert.equal(fs.existsSync(old), false);
  assert.ok(readLines().length > 0);
});

test('request outcomes are aggregated into the next sample and reset', async () => {
  diag.noteRequest('translate', { ok: true, ms: 100 });
  diag.noteRequest('translate', { ok: true, ms: 300 });
  diag.noteRequest('translate', { ok: false, code: 'local_unavailable', ms: 5 });
  const s1 = await diag.sample({ listProcesses: async () => [] });
  assert.deepEqual(s1.req.translate, { n: 3, fail: 1, codes: { local_unavailable: 1 }, avgMs: 135, maxMs: 300 });
  assert.equal(typeof s1.ram.freeGb, 'number');
  assert.equal(typeof s1.gemma.loaded, 'boolean');
  const s2 = await diag.sample({ listProcesses: async () => [] });
  assert.equal(s2.req, undefined);
  assert.equal(readLines().filter((l) => l.type === 'sample').length, 2);
});

test('POST /diag/client keeps only known fields', async () => {
  const response = await fetch(url + '/diag/client', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      source: 'tab', tabId: 7, host: 'www.youtube.com', videoId: 'abc', hidden: true,
      heapMb: 812.4, heapTotalMb: 900, heapLimitMb: 4096, videos: 1, translations: 120,
      asr: true, mseKb: 3900, splitKb: 12, asrPending: 2, url: 'https://secret.example/path', extra: 'x'.repeat(10),
    }),
  });
  assert.equal(response.status, 200);
  const line = readLines().filter((l) => l.type === 'client').at(-1);
  assert.equal(line.tabId, 7);
  assert.equal(line.hidden, true);
  assert.equal(line.heapMb, 812.4);
  assert.equal(line.asrPending, 2);
  assert.equal(line.url, undefined);
  assert.equal(line.extra, undefined);
});

test('report shows peaks, failures and events', () => {
  const lines = [
    { t: '2026-12-07T20:38:00.000Z', type: 'sample', ram: { totalGb: 31.7, freeGb: 7.1 }, vram: { freeGb: 1.6 }, degraded: false,
      gemma: { loaded: true }, procs: { chrome: { privGb: 4.2 }, llama: { privGb: 13.8 }, whisper: { privGb: 2.8 } } },
    { t: '2026-12-07T20:39:19.000Z', type: 'degraded', on: true, reason: 'мало ОЗУ: 5.9 ГБ' },
    { t: '2026-12-07T20:40:00.000Z', type: 'sample', ram: { totalGb: 31.7, freeGb: 4.9 }, vram: { freeGb: 1.5 }, degraded: true,
      gemma: { loaded: true }, procs: { chrome: { privGb: 21.3 }, llama: { privGb: 13.8 }, whisper: { privGb: 1.9 } },
      req: { translate: { n: 4, fail: 4, codes: { local_unavailable: 4 }, avgMs: 2, maxMs: 3 } } },
    { t: '2026-12-07T20:40:30.000Z', type: 'client', source: 'tab', tabId: 7, host: 'www.youtube.com', hidden: true, heapMb: 1500 },
  ];
  const text = report.render(lines, { step: 1, tz: 'UTC' });
  assert.match(text, /20:39:19 .*degraded ON/);
  assert.match(text, /21\.3/);
  assert.match(text, /translate 4\/4 fail \(local_unavailable 4\)/);
  assert.match(text, /min free RAM 4\.9/);
  assert.match(text, /max Chrome 21\.3/);
  assert.match(text, /tab 7 www\.youtube\.com: heap max 1500 MB .*hidden in 100%/);
});

test('a translation refused for low memory says so and how much RAM is free', async () => {
  const saved = { degraded: resources.state.degraded, loaded: lm.state.loaded, reachable: lm.state.reachable };
  try {
    resources.state.degraded = true;
    lm.state.reachable = true;
    lm.state.loaded = false;
    const response = await fetch(url + '/translate/lines', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lines: ['Hello there'], from: 'en', to: 'ru' }),
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error, 'local_unavailable');
    assert.equal(body.reason, 'low_memory');
    assert.equal(typeof body.freeRamGb, 'number');
  } finally {
    resources.state.degraded = saved.degraded;
    lm.state.loaded = saved.loaded;
    lm.state.reachable = saved.reachable;
  }
});
