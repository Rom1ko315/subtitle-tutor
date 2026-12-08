'use strict';

const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, afterEach, before, mock, test } = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-close-window-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const lm = require('../lmstudio');
const settings = require('../settings');
const spawn = mock.method(childProcess, 'spawn');
const { app, createShutdown, registerShutdownHandlers } = require('../server');
spawn.mock.restore();
const store = require('../learning/db');
const whisper = require('../whisper');
const tts = require('../tts');
const resources = require('../resources');
const diag = require('../diag');
const log = require('../log').logger('close-window-test');

const root = 'http://localhost:1234/api/v1/models';
const text = 'text-model';
const tutor = 'tutor-model';

const realFetch = globalThis.fetch;
let server;
let url;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

afterEach(() => lm.state.owned.clear());
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.db.close();
  // The target is a single directory created by mkdtemp in this test.
  fs.rmSync(tmp, { recursive: true, force: true });
});

function fakeModels(t, instances = new Map(), { unload, load, context = 8192, config = settings.get() } = {}) {
  const current = { ...config, lmstudio: { ...config.lmstudio, manageLoading: true, baseUrl: 'http://localhost:1234/v1/', model: text, tutorModelMatch: tutor } };
  t.mock.method(settings, 'get', () => ({ ...current }));
  const fetch = t.mock.method(globalThis, 'fetch', (address, options) => {
    if (address.startsWith(url)) return realFetch(address, options);
    if (address === root) {
      return Response.json({ models: [text, tutor].map((key) => ({
        key, type: 'llm', loaded_instances: (instances.get(key) || []).map((id) => ({
          id, config: { context_length: context },
        })),
      })) });
    }
    return unload(address, options);
  });
  const cli = t.mock.method(lm, 'runLms', async ([command, name, ...args]) => {
    if (command === 'load') {
      const ids = await load?.(name) ?? [`${name}-instance`];
      instances.set(name, ids);
      if (args.includes('-c')) context = Number(args[args.indexOf('-c') + 1]);
    } else {
      assert.equal(command, 'unload');
      for (const [key, ids] of instances) instances.set(key, ids.filter((id) => id !== name));
    }
  });
  return { cli, fetch, current };
}

test('prepare owns the discovered instance IDs and leaves a preloaded model alone', async (t) => {
  const { cli } = fakeModels(t, new Map([[tutor, ['external']]]), { load: () => ['own-1', 'own-2'] });
  await lm.load({ role: 'tutor' });
  assert.equal(lm.state.owned.size, 0);
  assert.equal(cli.mock.callCount(), 0);
  await lm.load();
  assert.deepEqual([...lm.state.owned], [[text, ['own-1', 'own-2']]]);
  assert.equal(await lm.unload({ idleBefore: lm.state.lastUsed }), true);
  assert.equal(await lm.unload({ idleBefore: lm.state.lastUsed }), false);
  assert.deepEqual(cli.mock.calls.map(({ arguments: [args] }) => args.slice(0, 2)), [
    ['load', text], ['unload', 'own-1'], ['unload', 'own-2'],
  ]);
});

test('switch, reload and idle unload remove retired ownership', async (t) => {
  let version = 0;
  const { cli } = fakeModels(t, new Map(), { load: (key) => [`${key}-${++version}`] });
  await lm.load();
  await lm.load({ role: 'tutor' });
  assert.deepEqual([...lm.state.owned], [[tutor, [`${tutor}-2`]]]);
  await lm.load({ role: 'tutor', force: true });
  assert.deepEqual([...lm.state.owned], [[tutor, [`${tutor}-3`]]]);
  assert.equal(await lm.unload({ idleBefore: lm.state.lastUsed }), true);
  assert.equal(lm.state.owned.size, 0);
  assert.deepEqual(cli.mock.calls.filter(({ arguments: [[cmd]] }) => cmd === 'unload')
    .map(({ arguments: [[, id]] }) => id), [`${text}-1`, `${tutor}-2`, `${tutor}-3`]);
});

function post(route, body = {}) {
  return realFetch(url + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

function externalUnloadLogCount() {
  const dir = process.env.ST_LOG_DIR;
  return fs.readdirSync(dir).filter((file) => file.startsWith('server-'))
    .flatMap((file) => fs.readFileSync(path.join(dir, file), 'utf8').trimEnd().split('\n'))
    .filter((line) => line.endsWith(lm.externalUnloadMessage)).length;
}

test('economy keeps external instances, reports the reason once and uses one discovery per tick', async (t) => {
  const instances = new Map([[text, ['external', 'ours']]]);
  lm.state.owned.set(text, ['ours']);
  const config = settings.get();
  const { cli, fetch } = fakeModels(t, instances, {
    config: { ...config, profile: 'economy', monitor: { ...config.monitor, minFreeVramGb: -2, minFreeRamGb: -2 } },
  });
  const before = externalUnloadLogCount();
  await resources.tick();
  assert.deepEqual(instances.get(text), ['external']);
  assert.equal(lm.state.owned.size, 0);
  assert.deepEqual(cli.mock.calls.map(({ arguments: [args] }) => args), [['unload', 'ours']]);

  const discoveries = fetch.mock.callCount();
  await resources.tick();
  await resources.tick();
  assert.equal(fetch.mock.callCount() - discoveries, 2);
  assert.equal(externalUnloadLogCount(), before + 1);
  const status = await (await realFetch(url + '/status')).json();
  assert.equal(status.resources.economyUnloadReason, 'loaded_externally');

  instances.delete(text);
  await resources.tick();
  assert.equal(resources.state.economyUnloadReason, null);
  instances.set(text, ['external-again']);
  await resources.tick();
  assert.equal(externalUnloadLogCount(), before + 2);
  instances.delete(text);
  await resources.tick();
});

test('explicit unload removes external instances of both roles', async (t) => {
  const instances = new Map([[text, ['external-text']], [tutor, ['external-tutor']]]);
  const { cli } = fakeModels(t, instances);
  const response = await post('/lmstudio/unload');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(cli.mock.calls.map(({ arguments: [args] }) => args), [
    ['unload', 'external-text'], ['unload', 'external-tutor'],
  ]);
  assert.equal(lm.state.loaded, false);
});

test('confirmed reload applies tuned context to an external model and records the new instance', async (t) => {
  const { cli } = fakeModels(t, new Map([[text, ['external-text']]]), { context: 2048 });
  t.mock.method(settings, 'readTuned', () => ({ gemma: { enabled: true, model: text, gpu: 0.6, context: 4096 } }));
  await lm.refresh();
  assert.equal(lm.state.mismatch.wanted.context, 4096);
  const response = await post('/lmstudio/apply');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  assert.deepEqual(cli.mock.calls.map(({ arguments: [args] }) => args), [
    ['unload', 'external-text'], ['load', text, '-y', '--gpu', '0.6', '-c', '4096'],
  ]);
  assert.equal(lm.state.loadedConfig.context_length, 4096);
  assert.deepEqual(lm.state.owned.get(text), [text + '-instance']);
});

test('changing profile protects an external model even when cached tuning requests a reload', { timeout: 5000 }, async (t) => {
  const instances = new Map([[text, ['external-text']]]);
  const { cli, current } = fakeModels(t, instances, { context: 2048 });
  current.profile = 'balance';
  t.mock.method(settings, 'update', ({ profile }) => Object.assign(current, { profile }));
  t.mock.method(settings, 'readTuned', () => ({ gemma: { enabled: true, model: text, gpu: 0.6, context: 4096 } }));
  t.mock.method(whisper, 'switchModel', async () => {});
  spawn.mock.mockImplementation((_command, args) => {
    assert.equal(args[args.indexOf('--owned-instances') + 1], '[]');
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    queueMicrotask(() => {
      child.stdout.write('@@RESULT {}\n');
      child.emit('close', 0);
    });
    return child;
  });
  t.after(() => spawn.mock.restore());
  const loaded = Promise.withResolvers();
  const realLoad = lm.load;
  t.mock.method(lm, 'load', (...args) => realLoad(...args).then(loaded.resolve, loaded.reject));
  const before = externalUnloadLogCount();
  const response = await post('/settings', { profile: 'quality' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).profile, 'quality');
  await loaded.promise;
  assert.equal(externalUnloadLogCount(), before + 1);
  assert.equal(cli.mock.callCount(), 0);
  assert.deepEqual(instances.get(text), ['external-text']);
  assert.equal(lm.state.owned.size, 0);
});

test('REST unload posts every owned ID in parallel and keeps failures for retry', async (t) => {
  const gates = new Map(['first', 'gone', 'failed'].map((id) => [id, Promise.withResolvers()]));
  const seen = [];
  const { cli } = fakeModels(t, new Map([[tutor, ['external']]]), {
    unload(url, options) {
      const { instance_id: id } = JSON.parse(options.body);
      seen.push({ url, method: options.method, signal: options.signal, id });
      return gates.get(id).promise;
    },
  });
  lm.state.owned.set(text, ['first', 'gone']);
  lm.state.owned.set(tutor, ['failed']);
  const pending = lm.unloadOwned();
  assert.deepEqual(seen.map(({ id }) => id), ['first', 'gone', 'failed']);
  for (const { url, method, signal } of seen) {
    assert.equal(url, root + '/unload');
    assert.equal(method, 'POST');
    assert.ok(signal instanceof AbortSignal);
  }
  gates.get('first').resolve(Response.json({}));
  gates.get('gone').resolve(Response.json({ error: { code: 'model_not_found' } }, { status: 404 }));
  gates.get('failed').reject(new Error('LM Studio unavailable'));
  assert.deepEqual(await pending, { unloaded: ['first', 'gone'], failed: ['failed'] });
  assert.deepEqual([...lm.state.owned], [[tutor, ['failed']]]);
  assert.equal(cli.mock.callCount(), 0);
});

test('REST unload times out during a hung request or response body', { timeout: 1000 }, async (t) => {
  const signals = [];
  fakeModels(t, new Map(), {
    unload(_url, { body, signal }) {
      signals.push(signal);
      const hung = new Promise(() => {});
      return JSON.parse(body).instance_id === 'request' ? hung : { ok: false, json: () => hung };
    },
  });
  lm.state.owned.set(text, ['request', 'body']);
  const start = Date.now();
  assert.deepEqual(await lm.unloadOwned({ timeoutMs: 25 }), { unloaded: [], failed: ['request', 'body'] });
  assert.ok(Date.now() - start < 1000);
  assert.ok(signals.every((signal) => signal.aborted && signal.reason.name === 'TimeoutError'));
});

test('shutdown cleanup also picks up IDs discovered by an active load', async (t) => {
  const loadStarted = Promise.withResolvers();
  const ids = Promise.withResolvers();
  const { cli } = fakeModels(t, new Map(), {
    load() {
      loadStarted.resolve();
      return ids.promise;
    },
    unload: () => Response.json({}),
  });
  const loading = lm.load();
  await loadStarted.promise;
  const cleanup = lm.unloadOwned();
  ids.resolve(['arrived-during-shutdown']);
  await loading;
  assert.deepEqual(await cleanup, { unloaded: ['arrived-during-shutdown'], failed: [] });
  assert.equal(cli.mock.callCount(), 1);
});

function shutdownHarness(t, unload) {
  const steps = [];
  for (const [component, name] of [[whisper, 'whisper'], [tts, 'tts'], [resources, 'resources'], [diag, 'diag']]) {
    t.mock.method(component, 'stop', () => steps.push(name));
  }
  t.mock.method(diag, 'record', (event) => steps.push(event));
  const unloadOwned = t.mock.method(lm, 'unloadOwned', unload);
  const exit = t.mock.fn();
  const schedule = t.mock.fn(() => 'timer');
  const cancel = t.mock.fn();
  return { shutdown: createShutdown({ exit, schedule, cancel }), unloadOwned, exit, schedule, cancel, steps };
}

test('shutdown runs cleanup once across repeated calls and exits after REST unload', async (t) => {
  const gate = Promise.withResolvers();
  const { shutdown, unloadOwned, exit, schedule, cancel, steps } = shutdownHarness(t, () => gate.promise);
  const first = shutdown('SIGHUP');
  await shutdown('SIGBREAK');
  assert.deepEqual(steps, ['whisper', 'tts', 'resources', 'stop', 'diag']);
  assert.deepEqual(unloadOwned.mock.calls.map((call) => call.arguments), [[{ timeoutMs: 3000 }]]);
  assert.equal(schedule.mock.calls[0].arguments[1], 4500);
  assert.equal(schedule.mock.callCount(), 1);
  assert.equal(exit.mock.callCount(), 0);
  gate.resolve({ unloaded: ['id'], failed: [] });
  await first;
  assert.deepEqual(cancel.mock.calls.map((call) => call.arguments), [['timer']]);
  assert.deepEqual(exit.mock.calls.map((call) => call.arguments), [[0]]);
  const logText = fs.readdirSync(process.env.ST_LOG_DIR).filter((file) => file.startsWith('server-'))
    .map((file) => fs.readFileSync(path.join(process.env.ST_LOG_DIR, file), 'utf8')).join('\n');
  assert.match(logText, /shutting down \(SIGHUP\)/);
  assert.match(logText, /shutdown model unload result {"unloaded":\["id"\],"failed":\[\]}/);
});

test('shutdown forces a zero exit after 4500 ms even if unload never settles', async (t) => {
  const { shutdown, unloadOwned, exit, schedule, cancel } = shutdownHarness(t, () => new Promise(() => {}));
  void shutdown('disconnect');
  await shutdown('SIGINT');
  const [[fallback, ms]] = schedule.mock.calls.map((call) => call.arguments);
  assert.equal(ms, 4500);
  assert.equal(exit.mock.callCount(), 0);
  fallback();
  assert.deepEqual(exit.mock.calls.map((call) => call.arguments), [[0]]);
  assert.equal(cancel.mock.callCount(), 0);
  assert.equal(unloadOwned.mock.callCount(), 1);
});

test('main shutdown registration handles SIGHUP, SIGBREAK and the other stop events', () => {
  const target = new EventEmitter();
  const reasons = [];
  registerShutdownHandlers((reason) => reasons.push(reason), target);
  const events = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK', 'disconnect'];
  for (const event of events) assert.equal(target.emit(event), true);
  assert.deepEqual(reasons, events);
});

test('the logger appends to disk before returning', () => {
  const marker = 'sync close-window marker';
  log.info(marker);
  const lines = fs.readdirSync(process.env.ST_LOG_DIR).filter((file) => file.startsWith('server-'))
    .flatMap((file) => fs.readFileSync(path.join(process.env.ST_LOG_DIR, file), 'utf8').trimEnd().split('\n'));
  assert.ok(lines.some((line) => line.endsWith(marker)));
});
