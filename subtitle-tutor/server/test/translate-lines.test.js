'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const childProcess = require('node:child_process');
const { before, after, beforeEach, test, mock } = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-translate-lines-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const spawn = mock.method(childProcess, 'spawn');
const { app } = require('../server');
spawn.mock.restore();
const lm = require('../lmstudio');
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

async function post(route, body, status = 200) {
  const response = await fetch(url + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status);
  return response.json();
}

beforeEach(async () => { await post('/translate/reset', {}); });

function model(t, ...answers) {
  const calls = [];
  t.mock.property(lm.state, 'reachable', true);
  t.mock.method(lm, 'chat', async ([system, user], options) => {
    const answer = answers[calls.length];
    calls.push({ system: system.content, user: user.content, temperature: options.temperature, timeoutMs: options.timeoutMs });
    assert.notEqual(answer, undefined, 'unexpected model call');
    return { text: typeof answer === 'function' ? await answer(options) : answer };
  });
  return calls;
}

const batches = [
  {
    from: 'en', to: 'ru',
    source: ['The bus stopped at the station.', 'Our train was late again.', 'We took a taxi home.'],
    translated: ['Автобус остановился на вокзале.', 'Наш поезд снова опоздал.', 'Мы поехали домой на такси.'],
    context: ['Earlier at the bus stop.', 'Later that night.'],
    translatedContext: ['Раньше, на остановке.', 'Позже тем же вечером.'],
    long: 'Автобус остановился на вокзале, когда до отправления другого поезда оставался ещё час, а наш поезд снова опоздал.',
    uncertain: ['We saw 19 owls in the park.', 'В парке мы увидели сов.'],
    numbers: [
      ['It costs $1,500.', '1500 долларов'],
      ['I have 2 kids.', 'двое детей'],
      ['See you at 10 PM.', 'в 22:00'],
      ['in the 21st century', 'в XXI веке'],
      ['Since 9/11.', 'После 11 сентября.'],
    ],
  },
  {
    from: 'ru', to: 'en',
    source: ['Автобус остановился на вокзале.', 'Наш поезд снова опоздал.', 'Мы поехали домой на такси.'],
    translated: ['The bus stopped at the station.', 'Our train was late again.', 'We took a taxi home.'],
    context: ['Раньше, на остановке.', 'Позже тем же вечером.'],
    translatedContext: ['Earlier at the bus stop.', 'Later that night.'],
    long: 'The bus stopped at the station an hour before the other train was scheduled to leave, and our train was late once again.',
    uncertain: ['В парке мы увидели 19 сов.', 'We saw owls in the park.'],
    numbers: [['Это стоит 1000 рублей.', '1,000 rubles']],
  },
];

const numbered = (lines) => lines.map((line, i) => `${i + 1}. ${line}`).join('\n');

for (const { from, to, source, translated, context, translatedContext, long, uncertain, numbers } of batches) {
  const request = (lines, extra) => post('/translate/lines', { lines, from, to, ...extra });
  const gemma = (lines, unsure = []) => ({ lines, provider: 'gemma', fallback: null, unsure });
  const cached = (lines) => ({ lines, provider: 'cache', fallback: null, unsure: [] });
  const [a, b, c] = source;
  const [x, y, z] = translated;
  const [earlier, later] = context;
  const [beforeText, afterText] = translatedContext;
  const [owlLine, noNumber] = uncertain;

  test(`${from}>${to}: legacy body, cached neighbours and caller context, cache hits and reset`, async (t) => {
    const calls = model(t, numbered([x, z]), numbered([beforeText, x, y, z, afterText]), `1. ${x}`, `3. ${y}`);
    assert.deepEqual(await request([a, c]), gemma([x, z]));
    assert.deepEqual(await request(source, { before: ['ignored', earlier], after: [later, 'ignored'] }), gemma(translated));
    assert.equal(calls[1].user, numbered([earlier, a, b, c, later]));
    assert.match(calls[1].system, /Never merge lines, never move words to another number, never skip a number\./);
    assert.match(calls[1].system, /idioms/);
    assert.equal(calls[1].temperature, 0);
    assert.deepEqual(await request(source), cached(translated));
    assert.equal(calls.length, 2);
    assert.deepEqual(await post('/translate/reset', {}), { ok: true, lines: 3, sentences: 0 });
    assert.deepEqual(await request([a]), gemma([x]));
    const padded = earlier.repeat(100);
    assert.deepEqual(await request([b], { before: ['ignored', padded, a], after: [c, padded, later] }), gemma([y]));
    assert.equal(calls[3].user, numbered([padded.slice(0, 400), a, b, c, padded.slice(0, 400)]));
  });

  test(`${from}>${to}: merged and empty answers retry once per line, in order`, async (t) => {
    // On the reported passage, E4B kept lines 1–5 in bounds with consecutive numbers:
    // “…it was a fully” → “…она была полностью”, followed by “государственной школой…”.
    const calls = model(t, `2. ${long}`, numbered([beforeText, x, y]), numbered([x, y, z]), numbered([y, z, afterText]));
    assert.deepEqual(await request(source, { before: [earlier], after: [later] }), gemma(translated));
    assert.deepEqual(calls.map(({ user }) => user), [
      numbered([earlier, a, b, c, later]),
      numbered([earlier, a, b]),
      numbered([a, b, c]),
      numbered([b, c, later]),
    ]);
    assert.ok(calls.every(({ temperature }) => temperature === 0));
  });

  test(`${from}>${to}: keeps cached lines inside a window and returns batch-relative unsure indices`, async (t) => {
    const owlLong = long.repeat(2);
    const calls = model(t, numbered([x, z]), numbered([x, y, long, owlLong]),
      `1. ${z}`, `3. ${owlLong}`, 'No numbered answer');
    assert.deepEqual(await request([a, c]), gemma([x, z]));
    const lines = [a, b, c, owlLine];
    assert.deepEqual(await request(lines), gemma([x, y, z, owlLong], [3]));
    assert.deepEqual(await request(lines), gemma([x, y, z, owlLong], [3]));
    assert.deepEqual(calls.map(({ user }) => user), [
      numbered([a, c]), numbered(lines), numbered([c, owlLine]), numbered([b, c, owlLine]), numbered([c, owlLine]),
    ]);
  });

  test(`${from}>${to}: retry answers that still duplicate each other are unsure`, async (t) => {
    const sources = from === 'en'
      ? ['The school belonged to the local public system.', 'A hundred pairs of sneakers sat behind glass.']
      : ['Школа входила в муниципальную систему образования.', 'За стеклом стояла целая сотня пар кроссовок.'];
    const repeated = to === 'ru'
      ? 'Школа входила в муниципальную систему образования.'
      : 'The school belonged to the local public system.';
    const calls = model(t, numbered([repeated, repeated]), `1. ${repeated}`, `2. ${repeated}`);
    assert.deepEqual(await request(sources), gemma([repeated, repeated], [0, 1]));
    assert.equal(calls.length, 3);
    assert.deepEqual(await post('/translate/reset', {}), { ok: true, lines: 0, sentences: 0 });
  });

  test(`${from}>${to}: common number formats pass on the first call and are cached`, async (t) => {
    const sources = numbers.map(([text]) => text);
    const translations = numbers.map(([, text]) => text);
    const calls = model(t, numbered(translations));
    assert.deepEqual(await request(sources), gemma(translations));
    assert.deepEqual(await request(sources), cached(translations));
    assert.equal(calls.length, 1);
  });

  test(`${from}>${to}: accepts a retry whose only issue is the numbers check`, async (t) => {
    const calls = model(t, `1. ${noNumber}`, `1. ${noNumber}`);
    assert.deepEqual(await request([owlLine]), gemma([noNumber]));
    assert.deepEqual(await request([owlLine]), cached([noNumber]));
    assert.equal(calls.length, 2);
  });

  test(`${from}>${to}: spends retry slots on hard failures before numbers-only answers`, async (t) => {
    t.mock.method(performance, 'now', () => 0);
    const calls = model(t, `1. ${noNumber}`, `2. ${x}`, `2. ${y}`, `2. ${z}`);
    const lines = [owlLine, a, b, c];
    assert.deepEqual(await request(lines), gemma([noNumber, x, y, z]));
    assert.deepEqual(calls.map(({ user }) => user), [
      numbered(lines), numbered([owlLine, a, b]), numbered([a, b, c]), numbered([b, c]),
    ]);
  });

  test(`${from}>${to}: gives slow retries at most 8 seconds and caches the good lines`, async (t) => {
    let clock = 0;
    t.mock.method(performance, 'now', () => clock);
    const slow = (text) => ({ timeoutMs }) => {
      clock += Math.min(5000, timeoutMs);
      if (timeoutMs < 5000) throw Object.assign(new Error('model timed out'), { code: 'lmstudio_timeout' });
      return text;
    };
    const calls = model(t, slow(`1. ${x}\n5. ${noNumber}`), slow(`2. ${y}`), slow(`2. ${z}`));
    assert.deepEqual(await request([a, b, c, later, owlLine]), gemma([x, y, '', '', noNumber], [2, 3]));
    assert.deepEqual(calls.map(({ timeoutMs }) => timeoutMs), [20_000, 8000, 3000]);
    assert.equal(clock, 13_000);
    assert.deepEqual(await request([a, b, owlLine]), cached([x, y, noNumber]));
  });

  test(`${from}>${to}: starts at most three retries even with time left`, async (t) => {
    t.mock.method(performance, 'now', () => 0);
    const calls = model(t, `1. ${x}`, `2. ${y}`, `2. ${z}`, `2. ${afterText}`);
    assert.deepEqual(await request([a, b, c, later, earlier]), gemma([x, y, z, afterText, ''], [4]));
    assert.equal(calls.length, 4);
  });

  test(`${from}>${to}: cancels an active retry in time to return the first pass`, async (t) => {
    let clock = 0;
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    t.mock.method(performance, 'now', () => clock);
    t.mock.method(AbortSignal, 'timeout', (ms) => ms === 6000 ? deadline.signal : timeout(ms));
    const calls = model(t, () => {
      clock = 20_000;
      return `1. ${x}`;
    }, ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      queueMicrotask(() => {
        clock = 26_000;
        deadline.abort(new DOMException('Retry budget expired', 'TimeoutError'));
      });
    }));
    assert.deepEqual(await request(source), gemma([x, '', ''], [1, 2]));
    assert.deepEqual(calls.map(({ timeoutMs }) => timeoutMs), [20_000, 6000]);
    assert.deepEqual(await request([a]), cached([x]));
  });

  test(`${from}>${to}: uses a completed retry even if its deadline has just passed`, async (t) => {
    let clock = 0;
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    t.mock.method(performance, 'now', () => clock);
    t.mock.method(AbortSignal, 'timeout', (ms) => ms === 6000 ? deadline.signal : timeout(ms));
    const calls = model(t, () => {
      clock = 20_000;
      return `1. ${x}`;
    }, ({ signal }) => {
      clock = 26_001;
      deadline.abort();
      assert.equal(signal.aborted, true);
      return `2. ${y}`;
    });
    assert.deepEqual(await request(source), gemma([x, y, ''], [2]));
    assert.deepEqual(await request([a, b]), cached([x, y]));
    assert.deepEqual(calls.map(({ timeoutMs }) => timeoutMs), [20_000, 6000]);
  });

  for (const code of ['local_busy', 'local_failed', 'lmstudio_timeout', 'AbortError']) {
    test(`${from}>${to}: a retry throwing ${code} keeps the first-pass answer`, async (t) => {
      const fail = () => { throw Object.assign(new Error(code), { code }); };
      const calls = model(t, `1. ${x}\n2. ${long.repeat(2)}`, fail);
      assert.deepEqual(await request(source), gemma([x, long.repeat(2), ''], [1, 2]));
      assert.deepEqual(await request([a]), cached([x]));
      assert.equal(calls.length, 2);
    });
  }

  test(`${from}>${to}: a first-call failure still reaches the client`, async (t) => {
    const calls = model(t, () => { throw Object.assign(new Error('busy'), { code: 'local_busy' }); });
    const response = await post('/translate/lines', { lines: source, from, to }, 503);
    assert.equal(response.error, 'local_busy');
    assert.equal(calls.length, 1);
  });

  test(`${from}>${to}: reset prevents an in-flight reply from refilling the server cache`, async (t) => {
    const pending = Promise.withResolvers();
    const entered = Promise.withResolvers();
    t.mock.property(lm.state, 'reachable', true);
    const chat = t.mock.method(lm, 'chat', async () => {
      entered.resolve();
      await pending.promise;
      return { text: `1. ${x}` };
    });
    const initialRequest = request([a]);
    try {
      await Promise.race([entered.promise, initialRequest]);
      assert.deepEqual(await post('/translate/reset', {}), { ok: true, lines: 0, sentences: 0 });
    } finally {
      pending.resolve();
    }
    assert.deepEqual(await initialRequest, gemma([x]));
    assert.deepEqual(await request([a]), gemma([x]));
    assert.equal(chat.mock.callCount(), 2);
  });
}
