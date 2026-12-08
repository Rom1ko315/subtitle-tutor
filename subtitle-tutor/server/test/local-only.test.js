'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const childProcess = require('node:child_process');
const { before, after, afterEach, test, mock } = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-local-only-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const spawn = mock.method(childProcess, 'spawn');
const { app } = require('../server');
spawn.mock.restore();
const settings = require('../settings');
const lm = require('../lmstudio');
const claude = require('../claude');
const router = require('../router');
const store = require('../learning/db');

afterEach(() => lm.state.owned.clear());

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

async function post(route, body) {
  const response = await fetch(url + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json() };
}

const translation = { text: 'Hello', from: 'en', to: 'ru' };
const transcript = { lines: [{ start: 1.23, text: 'Raw Whisper text.' }] };
const chat = { videoId: 'local-only', nativeLang: 'ru', targetLang: 'en', message: 'Hello' };
const down = { code: 'local_unavailable', status: 503 };

test('default routing never invokes Claude while LM Studio is down', async (t) => {
  assert.equal(settings.get().claudeEnabled, false);
  assert.equal(settings.get().tutorProvider, 'lmstudio');
  assert.equal(settings.get().routing.chat, 'local');
  assert.equal(router.wantedProvider('chat'), 'local');
  t.mock.method(lm, 'chat', async () => { throw Object.assign(new Error('LM Studio down'), { code: 'local_unavailable' }); });
  const ask = t.mock.method(claude, 'ask');
  const oneShot = t.mock.method(claude, 'oneShot');
  await assert.rejects(router.translate(translation), down);
  await assert.rejects(router.translateLines({ ...translation, lines: ['Hello'] }), down);
  await assert.rejects(router.dictionary({ word: 'hello' }), down);
  await assert.rejects(router.chat(chat), down);
  await assert.rejects(router.review(chat), down);
  await assert.rejects(router.proactive(chat), down);
  await assert.rejects(router.summarize({ ...chat, ...transcript }), down);
  await assert.rejects(router.learningTask('evaluate', 'system', 'text'), down);
  const raw = await router.cleanup(transcript);
  assert.equal(raw.result, transcript.lines);
  assert.equal(raw.provider, 'rules');
  const segmented = await router.segment({ text: 'Hello. Привет.', nativeLang: 'ru' });
  assert.equal(segmented.provider, 'rules');
  assert.deepEqual(segmented.result.map(({ lang }) => lang), ['en', 'ru']);
  assert.equal(ask.mock.callCount(), 0);
  assert.equal(oneShot.mock.callCount(), 0);
});

test('HTTP returns a single error code and keeps the raw cleanup fallback', async (t) => {
  t.mock.property(lm.state, 'reachable', false);
  const ask = t.mock.method(claude, 'ask');
  const oneShot = t.mock.method(claude, 'oneShot');
  for (const [route, body] of [
    ['/translate', translation], ['/translate/lines', { lines: ['Hello'] }],
    ['/dictionary', { word: 'hello' }], ['/chat', chat], ['/review', chat], ['/summarize', transcript],
  ]) {
    assert.deepEqual(await post(route, body), { status: 503, body: { error: 'local_unavailable' } });
  }
  assert.deepEqual(await post('/cleanup', transcript), {
    status: 200, body: { ...transcript, provider: 'rules', fallback: 'local_unavailable' },
  });
  assert.equal(ask.mock.callCount(), 0);
  assert.equal(oneShot.mock.callCount(), 0);
});

test('only explicit tutor opt-in reaches Claude, even with legacy translation routing', async (t) => {
  const config = settings.get();
  const policy = { ...config, claudeEnabled: true, routing: { ...config.routing, translate: 'claude' } };
  t.mock.method(settings, 'get', () => policy);
  t.mock.property(lm.state, 'reachable', false);
  const reply = { say: [{ lang: 'en', text: 'Hello' }], show: 'Hello' };
  const ask = t.mock.method(claude, 'ask', async () => ({ reply }));
  const oneShot = t.mock.method(claude, 'oneShot', async () => '{"ok":true}');
  await assert.rejects(router.chat(chat), down);
  assert.equal(ask.mock.callCount(), 0);
  policy.tutorProvider = 'claude';
  policy.claudeEnabled = false;
  await assert.rejects(router.review(chat), down);
  assert.equal(ask.mock.callCount(), 0);
  policy.claudeEnabled = true;
  await assert.rejects(router.translate(translation), down);
  assert.equal(oneShot.mock.callCount(), 0);
  assert.equal((await router.chat(chat)).provider, 'claude');
  assert.equal((await router.review(chat)).provider, 'claude');
  assert.equal(ask.mock.callCount(), 2);
  assert.equal((await router.learningTask('evaluate', 'system', 'text'))._provider, 'claude');
  assert.equal(oneShot.mock.callCount(), 1);
});

const textKey = 'gemma-4-e4b-it-qat';
const tutorKey = 'gemma-4-12b-it-qat';

test('pickModel selects the shared default and supports separate roles when configured', (t) => {
  const text = { key: textKey, type: 'llm', loaded: true };
  const tutor = { key: tutorKey, type: 'llm', loaded: false };
  mockLmSettings(t, {});
  assert.equal(lm.pickModel([text, tutor], 'text'), tutor);
  assert.equal(lm.pickModel([text, tutor], 'tutor'), tutor);
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b' });
  assert.equal(lm.pickModel([text, tutor], 'text'), text);
  assert.equal(lm.pickModel([text, tutor], 'tutor'), tutor);
  assert.equal(lm.pickModel([text], 'tutor'), null);
  assert.equal(lm.pickModel([tutor], 'text'), null);
});

test('stripReasoning removes Gemma and think blocks and a leading thought paragraph', () => {
  const answer = '{"show":"Hello"}';
  assert.equal(lm.stripReasoning(`<|channel>thought\nprivate analysis<channel|>\n${answer}`), answer);
  assert.equal(lm.stripReasoning(`<think>private\nanalysis</think>${answer}`), answer);
  assert.equal(lm.stripReasoning(`thought\r\nprivate analysis\r\n\r\n${answer}`), answer);
  assert.equal(lm.stripReasoning('thought\nprivate analysis\nsecond line\n\nHello'), 'Hello');
  assert.equal(lm.stripReasoning('Thoughts on this video…\nHere is my answer.'), 'Thoughts on this video…\nHere is my answer.');
  assert.equal(lm.stripReasoning('Thought'), 'Thought');
  assert.equal(lm.stripReasoning('Thought\nHere is my answer.'), 'Thought\nHere is my answer.');
  assert.equal(lm.stripReasoning('Thought\nHere is my answer.\n\nMore.'), 'Thought\nHere is my answer.\n\nMore.');
  assert.equal(lm.stripReasoning('thought\nHere is my answer.\n\n '), 'thought\nHere is my answer.');
  assert.equal(lm.stripReasoning('thought \nThis is my answer.\n\nMore.'), 'thought \nThis is my answer.\n\nMore.');
  assert.equal(lm.stripReasoning('Public <think>unfinished analysis'), 'Public');
  assert.equal(lm.stripReasoning('I thought\nabout it.'), 'I thought\nabout it.');
  assert.equal(lm.stripReasoning(answer), answer);
});

const realFetch = globalThis.fetch;
const realLmChat = lm.chat;
const messages = [{ role: 'user', content: 'Hello' }];

function fakeLm(t, { loaded = null, context, onCommand, onCompletion } = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    if (address.startsWith(url)) return realFetch(address, options);
    if (address.endsWith('/api/v1/models')) {
      return Response.json({ models: [textKey, tutorKey].map((key) => ({
        key, type: 'llm', loaded_instances: loaded === key ? [{ id: key, config: { context_length: context } }] : [],
      })) });
    }
    assert.match(address, /\/chat\/completions$/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, loaded);
    assert.equal(body.reasoning_effort, 'none');
    calls.push(['complete', body.model]);
    if (onCompletion) return onCompletion(options.signal);
    return Response.json({ choices: [{ message: { content: '<think>hidden</think>Hello', reasoning_content: 'also hidden' } }] });
  });
  spawn.mock.mockImplementation((_command, args) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    const finish = () => {
      if (args[0] === 'unload') {
        assert.equal(args[1], loaded);
        loaded = null;
      } else {
        assert.equal(loaded, null);
        loaded = args[1];
        context = Number(args[args.indexOf('-c') + 1]);
      }
      child.emit('close', 0);
    };
    child.kill = () => { calls.push(['kill', ...args.slice(0, 2)]); child.emit('close', null); };
    if (onCommand) onCommand(args, finish);
    else queueMicrotask(finish);
    return child;
  });
  t.after(() => spawn.mock.restore());
  return calls;
}

function mockLmSettings(t, overrides) {
  const config = settings.get();
  // Pinned defaults: the tests must not depend on which model config.json currently selects.
  const defaults = { model: 'auto', modelMatch: 'gemma-4-12b', tutorModelMatch: 'gemma-4-12b' };
  t.mock.method(settings, 'get', () => ({ ...config, lmstudio: { ...config.lmstudio, ...defaults, ...overrides } }));
}

test('switches serialize inference, apply role-specific params and report both keys', async (t) => {
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b' });
  const calls = fakeLm(t);
  t.mock.method(settings, 'readTuned', () => ({ gemma: { enabled: true, model: textKey, gpu: 0.6, context: 4096 } }));
  await lm.load();
  const replies = await Promise.all([lm.chat(messages, { role: 'tutor' }), lm.chat(messages, { role: 'text' })]);
  assert.deepEqual(replies.map(({ text }) => text), ['Hello', 'Hello']);
  assert.deepEqual(calls, [
    ['load', textKey, '-y', '--gpu', '0.6', '-c', '4096'],
    ['unload', textKey], ['load', tutorKey, '-y', '-c', '8192'], ['complete', tutorKey],
    ['unload', tutorKey], ['load', textKey, '-y', '--gpu', '0.6', '-c', '4096'], ['complete', textKey],
  ]);
  const response = await fetch(url + '/status');
  const { lmstudio } = await response.json();
  assert.equal(lmstudio.textModel, textKey);
  assert.equal(lmstudio.tutorModel, tutorKey);
  assert.equal(lmstudio.loadedModel, textKey);
  assert.deepEqual(lmstudio.loadedModels, [textKey]);
});

test('shared model loads once at tutor context and ignores tuned overrides', async (t) => {
  const tuned = require('../paths').tunedFile();
  fs.writeFileSync(tuned, JSON.stringify({ gemma: { enabled: true, model: tutorKey, gpu: 0.6, context: 16384 } }));
  t.after(() => fs.unlinkSync(tuned));
  const calls = fakeLm(t);
  for (const role of ['text', 'tutor', 'text']) {
    assert.equal((await lm.chat(messages, { role })).text, 'Hello');
  }
  await lm.refresh();
  assert.equal(lm.state.mismatch, null);
  await lm.load({ force: true });
  const response = await fetch(url + '/status');
  const { lmstudio } = await response.json();
  assert.equal(lmstudio.mismatch, null);
  assert.equal(lmstudio.textModel, tutorKey);
  assert.equal(lmstudio.tutorModel, tutorKey);
  assert.deepEqual(lmstudio.loadedModels, [tutorKey]);
  assert.deepEqual(calls, [
    ['load', tutorKey, '-y', '-c', '8192'],
    ['complete', tutorKey], ['complete', tutorKey], ['complete', tutorKey],
  ]);
  assert.equal(await lm.unload({ idleBefore: lm.state.lastUsed - 1 }), false);
  assert.equal(await lm.unload({ idleBefore: lm.state.lastUsed }), true);
  assert.deepEqual(calls.filter(([command]) => command === 'unload'), [['unload', tutorKey]]);
});

test('text waiting on the same loaded key does not get local_busy', { timeout: 5000 }, async (t) => {
  mockLmSettings(t, { modelMatch: '12b' });
  const active = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  const answer = () => Response.json({ choices: [{ message: { content: 'Hello' } }] });
  let first = true;
  const calls = fakeLm(t, { loaded: tutorKey, context: 8192, onCompletion: async () => {
    if (first) {
      first = false;
      active.resolve();
      await unblock.promise;
    }
    return answer();
  } });
  const tutor = lm.chat(messages, { role: 'tutor' });
  await active.promise;
  const text = lm.chat(messages, { role: 'text', timeoutMs: 20 });
  try {
    const outcome = await Promise.race([
      text,
      new Promise((resolve) => setTimeout(resolve, 50, 'waiting')),
    ]);
    assert.equal(outcome, 'waiting');
  } finally {
    unblock.resolve();
    await tutor;
  }
  assert.equal((await text).text, 'Hello');
  assert.deepEqual(calls, [['complete', tutorKey], ['complete', tutorKey]]);
});

test('HTTP disconnect and text wait timeout skip queued switching while the tutor loads', { timeout: 5000 }, async (t) => {
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b', timeoutMs: 40 });
  const loading = Promise.withResolvers();
  const queued = Promise.withResolvers();
  const calls = fakeLm(t, { onCommand: (_args, finish) => loading.resolve(finish) });
  const tutor = realLmChat(messages, { role: 'tutor' });
  const finish = await loading.promise;
  const client = new AbortController();
  t.mock.method(lm, 'chat', (input, options) => {
    queued.resolve(options.signal);
    return realLmChat(input, options);
  });
  try {
    const response = fetch(url + '/translate/lines', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lines: ['Abandoned subtitle'] }),
      signal: client.signal,
    });
    const signal = await queued.promise;
    const disconnected = once(signal, 'abort');
    client.abort();
    await assert.rejects(response, { name: 'AbortError' });
    await disconnected;
    assert.deepEqual(await post('/translate', translation), { status: 503, body: { error: 'local_busy' } });
  } finally {
    finish();
    await tutor;
  }
  await lm.withModelLock(() => {});
  assert.deepEqual(calls, [
    ['load', tutorKey, '-y', '-c', '8192'], ['complete', tutorKey],
  ]);
});

test('text switch wait can expire before an active load finishes', { timeout: 5000 }, async (t) => {
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b', timeoutMs: 40 });
  const loading = Promise.withResolvers();
  const calls = fakeLm(t, {
    onCommand: (args, finish) => {
      if (args[0] === 'unload' || args[1] === tutorKey) queueMicrotask(finish);
      else loading.resolve(finish);
    },
  });
  await lm.load({ role: 'tutor' });
  const response = post('/translate', translation);
  const finish = await loading.promise;
  try {
    assert.deepEqual(await response, { status: 503, body: { error: 'local_busy' } });
    assert.equal(lm.state.loading, true);
  } finally {
    finish();
    await lm.withModelLock(() => {});
  }
  assert.equal((await post('/translate', translation)).status, 200);
  assert.deepEqual(calls.map((args) => args.slice(0, 2)), [
    ['load', tutorKey], ['unload', tutorKey], ['load', textKey], ['complete', textKey],
  ]);
});

test('model load and unload deadlines kill stuck CLI processes and report unavailability', async (t) => {
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b', loadTimeoutMs: 15 });
  const calls = fakeLm(t, {
    onCommand: (args, finish) => {
      if (args[0] === 'load' && args[1] === tutorKey) queueMicrotask(finish);
    },
  });
  await assert.rejects(lm.load(), { code: 'local_unavailable', message: 'lms load: timeout after 15 ms' });
  await lm.load({ role: 'tutor' });
  const failure = await post('/translate', translation);
  assert.deepEqual(failure, { status: 503, body: { error: 'local_unavailable' } });
  assert.deepEqual(calls.map((args) => args.slice(0, args[0] === 'kill' ? 3 : 2)), [
    ['load', textKey], ['kill', 'load', textKey],
    ['load', tutorKey], ['unload', tutorKey], ['kill', 'unload', tutorKey],
  ]);
  assert.equal(lm.state.loading, false);
});

test('loaded tutor without a reported context is reused', async (t) => {
  const calls = fakeLm(t, { loaded: tutorKey });
  await lm.chat(messages, { role: 'tutor' });
  await lm.chat(messages, { role: 'tutor' });
  assert.deepEqual(calls, [['complete', tutorKey], ['complete', tutorKey]]);
});

test('malformed, empty and timed-out completions return HTTP 502 details', async (t) => {
  mockLmSettings(t, { modelMatch: 'gemma-4-e4b', timeoutMs: 40 });
  const responses = [
    () => new Response('invalid LM Studio JSON'),
    () => Response.json({ choices: [{ message: { content: '<think>only reasoning</think>' } }] }),
    () => Response.json({ choices: [{ message: { content: 'invalid dictionary JSON' } }] }),
    () => Response.json({ choices: [{ message: { content: 'invalid segment JSON' } }] }),
    (signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  ];
  fakeLm(t, { loaded: textKey, onCompletion: (signal) => responses.shift()(signal) });
  for (const [route, body, detail] of [
    ['/translate', translation, 'LM Studio вернула некорректный JSON'],
    ['/cleanup', transcript, 'LM Studio вернула пустой ответ'],
    ['/dictionary', { word: 'hello' }, 'bad dictionary output'],
    ['/segment', translation, 'bad segmentation output: invalid segment JSON'],
    ['/translate', translation, 'LM Studio не ответила за 40 мс'],
  ]) {
    assert.deepEqual(await post(route, body), { status: 502, body: { error: 'local_failed', detail } });
    assert.equal(lm.state.reachable, true);
  }
});
