const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: settle } = require('node:timers/promises');
const { Script } = require('node:vm');

const worker = new Script(readFileSync(require.resolve('../../extension/bg-asr.js'), 'utf8'));
const ST_AsrQueue = require('../../extension/lib/asr-queue.js');
const ST_Cues = require('../../extension/lib/cues.js');
const ST_VideoId = require('../../extension/lib/video-id.js');
const tabId = 7;
const tabUrl = 'http://127.0.0.1/video.html';
const videoId = ST_VideoId.webVideoId(tabUrl);
const source = 'same video element';
const documentId = 'same document';
const panelUrl = 'chrome-extension://test/sidepanel.html';

function signal() {
  const listeners = [];
  return {
    addListener: (listener) => listeners.push(listener),
    emit: (...args) => listeners.forEach((listener) => listener(...args)),
  };
}

function runWorker(storage, server, clock) {
  const broadcasts = [];
  let url = tabUrl;
  let jobNumber = 0;
  const runtime = {
    onConnect: signal(),
    onMessage: signal(),
    getURL: (file) => 'chrome-extension://test/' + file,
    sendMessage: async (message) => { broadcasts.push(message); },
  };
  const tabs = {
    onRemoved: signal(), onUpdated: signal(),
    get: async () => ({ id: tabId, url }),
    sendMessage: async () => ({ source }),
  };
  const onCommitted = signal();
  worker.runInNewContext({
    ST_AsrQueue, ST_Cues, ST_VideoId, captureTabId: null,
    Date: { now: () => clock.now },
    crypto: { randomUUID: () => 'job-' + ++jobNumber },
    localServerUrl: async () => 'http://127.0.0.1:8765',
    postLocalJson: server,
    chrome: { runtime, tabs, storage: { session: {
      get: async (key) => ({ [key]: structuredClone(storage[key]) }),
      set: async (entries) => Object.assign(storage, structuredClone(entries)),
      remove: async (key) => { delete storage[key]; },
    } }, webNavigation: { onCommitted } },
  });
  return {
    broadcasts, tabs, onCommitted,
    panel: (type) => new Promise((reply) => runtime.onMessage.emit({ type, tabId, frameId: 0, videoId }, { url: panelUrl }, reply)),
    content: (message) => new Promise((reply) => runtime.onMessage.emit(message, { tab: { id: tabId } }, reply)),
    navigate(nextUrl) {
      url = nextUrl;
      tabs.onUpdated.emit(tabId, { url });
    },
    connect(frameId = 0) {
      const received = [];
      const onMessage = signal();
      const onDisconnect = signal();
      runtime.onConnect.emit({
        name: 'asr', sender: { tab: { id: tabId, url }, frameId, documentId },
        onMessage, onDisconnect, postMessage: (msg) => received.push(msg),
      });
      return {
        received, disconnect: () => onDisconnect.emit(),
        send: (type, fields) => onMessage.emit({ type, source, ...fields }),
      };
    },
  };
}

test('shares one job with the panel, replays init on restart and status none, and stops on navigation', async () => {
  const storage = {};
  const requests = [];
  const clock = { now: 10_000 };
  let status = 'ok';
  const line = { start: 1, end: 3.5, text: 'First caption', seq: 1 };
  const server = async (route, body) => {
    requests.push({ route, body });
    if (route === '/stream/tick') {
      if (status === 'none') return { status };
      return { status, lines: body.since ? [] : [line], seq: 1, ahead: 2, buffered: 3 };
    }
    return { ok: true };
  };
  const fragment = { sb: 1, mime: 'audio/webm', start: 0, end: 2, init: 'header', data: 'bytes' };
  const time = { t: 1.5, paused: false, rate: 1.25 };
  const routes = (route) => requests.filter((r) => r.route === route).map((r) => r.body);
  let bg = runWorker(storage, server, clock);
  let port = bg.connect();
  port.send('cs:asr-select', { overlay: true });
  await settle();
  assert.equal(port.received.at(-1).replay, true);
  const originalJob = storage['streamAsr:' + tabId].jobId;
  assert.equal((await bg.panel('bg:asr-start')).state.overlay, true);
  port.send('cs:mse', fragment);
  port.send('cs:mse', { ...fragment, start: 2, end: 4 });
  port.send('cs:time', time);
  await settle();
  assert.deepEqual(routes('/stream/push').map((f) => f.init), ['header', undefined]);
  assert.equal(routes('/stream/tick')[0].rate, 1.25);
  assert.equal(bg.broadcasts.at(-1).lines[0].text, line.text);
  await bg.panel('bg:asr-stop');
  assert.equal(routes('/stream/stop').length, 0);

  port.disconnect();
  bg = runWorker(storage, server, clock);
  port = bg.connect();
  port.send('cs:asr-select', { overlay: true });
  await settle();
  assert.equal(port.received.at(-1).replay, true);
  port.send('cs:mse', fragment);
  port.send('cs:time', time);
  await settle();
  assert.equal(routes('/stream/push').at(-1).init, 'header');
  assert.equal(routes('/stream/tick').at(-1).since, 0);
  assert.equal(storage['streamAsr:' + tabId].jobId, originalJob);

  clock.now += 4000;
  status = 'none';
  port.send('cs:time', time);
  await settle();
  assert.ok(port.received.some((msg) => msg.type === 'asr:lines' && msg.status === 'none'));
  assert.equal(port.received.filter((msg) => msg.replay).length, 2);
  port.send('cs:mse', fragment);
  await settle();
  assert.equal(routes('/stream/push').at(-1).init, 'header');

  bg.onCommitted.emit({ tabId, frameId: 0, documentId: 'new document' });
  await settle();
  assert.equal(port.received.at(-1).type, 'asr:stopped');
  assert.equal(port.received.at(-1).reason, 'document-navigation');
  assert.equal(routes('/stream/stop').at(-1).videoId, originalJob);
  assert.equal(storage['streamAsr:' + tabId], undefined);
});

test('tab navigation notifies the iframe that can select its unchanged logical video again', async () => {
  const storage = {};
  const requests = [];
  const bg = runWorker(storage, async (route, body) => {
    requests.push({ route, body });
    return { ok: true };
  }, { now: 10_000 });
  const iframe = bg.connect(4);
  iframe.send('cs:asr-select', { overlay: true });
  await settle();
  const oldJob = storage['streamAsr:' + tabId].jobId;

  bg.navigate(tabUrl + '?next=1');
  await settle();
  assert.deepEqual({ ...iframe.received.at(-1) }, { type: 'asr:stopped', source, reason: 'tab-navigation' });
  assert.equal(requests.find((r) => r.route === '/stream/stop')?.body.videoId, oldJob);

  iframe.send('cs:asr-select', { overlay: true });
  await settle();
  const job = storage['streamAsr:' + tabId];
  assert.equal(job.source, source);
  assert.notEqual(job.jobId, oldJob);
  assert.equal(job.videoId, ST_VideoId.webVideoId(tabUrl + '?next=1'));
  assert.equal(iframe.received.at(-1).active, true);
});

test('translation batches go to the other language and forward optional context', async () => {
  const requests = [];
  const bg = runWorker({}, async (route, body) => {
    requests.push({ route, body });
    return { lines: ['translated'] };
  }, { now: 10_000 });
  for (const [from, to] of [['ru', 'en'], ['en', 'ru']]) {
    const lines = [from === 'ru' ? 'Сейчас' : 'Now'];
    await bg.content({ type: 'cs:asr-translate', lines, from });
    const { route, body } = requests.at(-1);
    assert.equal(route, '/translate/lines');
    assert.deepEqual({ ...body }, { lines, from, to });
    const before = [from === 'ru' ? 'До' : 'Before'];
    const after = [from === 'ru' ? 'После' : 'After'];
    await bg.content({ type: 'cs:asr-translate', lines, from, before, after });
    assert.deepEqual({ ...requests.at(-1).body }, { lines, from, to, before, after });
  }
});
