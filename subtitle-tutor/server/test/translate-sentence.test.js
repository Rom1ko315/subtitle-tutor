'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { before, after, beforeEach, test, mock } = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-translate-sentence-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const spawn = mock.method(require('node:child_process'), 'spawn');
const { app } = require('../server');
spawn.mock.restore();
const claude = require('../claude');
const lm = require('../lmstudio');
const settings = require('../settings');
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

const reset = () => post('/translate/reset', {});
beforeEach(reset);

function model(t, ...answers) {
  const calls = [];
  t.mock.property(lm.state, 'reachable', true);
  t.mock.method(lm, 'chat', async ([system, user], options) => {
    const answer = answers[calls.length];
    calls.push({ system: system.content, user: user.content, ...options });
    assert.notEqual(answer, undefined, 'unexpected model call');
    return { text: typeof answer === 'function' ? await answer(options) : answer };
  });
  return calls;
}

const english = ['We reached the bank.', 'A boatman waved.', 'He lowered the ladder.', 'The ferry pulled away.'];
const russian = ['Мы дошли до берега.', 'Паромщик помахал.', 'Он опустил трап.', 'Паром отчалил.'];

function enableNext(t) {
  const config = settings.get();
  t.mock.method(settings, 'get', () => ({ ...config, translation: { ...config.translation, sentenceNext: true } }));
}

for (const [from, to, sources, translations, channel, title] of [
  ['en', 'ru', english, russian, 'River Walks', 'The Last Ferry'],
  ['ru', 'en', russian, english, 'Прогулки у реки', 'Последний паром'],
]) {
  const videoId = 'ferry';
  const text = sources[2];
  const translation = translations[2];
  const input = { text, from, to, videoId };
  const request = (extra, status) => post('/translate/sentence', { ...input, ...extra }, status);
  const gemma = (answer = translation, unsure = false) => ({ translation: answer, provider: 'gemma', fallback: null, cached: false, unsure });
  const cached = { ...gemma(), provider: 'cache', cached: true };
  const context = {
    channel, title,
    before: [0, 1].map((i) => ({ text: sources[i], translation: translations[i] })),
    after: [sources[3]],
  };
  const earlier = ['Earlier:', ...context.before.map((line) => `- ${line.text} => ${line.translation}`)];
  const target = `Translate: ${text}`;
  const prompt = [`Video: ${channel} — ${title}`, ...earlier, target].join('\n');
  const nextPrompt = [`Video: ${channel} — ${title}`, ...earlier, 'Next:', `- ${sources[3]}`, target].join('\n');

  test(`${from}>${to}: sentence context order, optional metadata, cache by video and reset counts`, async (t) => {
    assert.equal(settings.get().translation?.sentenceNext, false);
    const calls = model(t, translation, translation, `1. ${translation}`, translation);
    assert.deepEqual(await request(context), gemma());
    assert.deepEqual(await request({ title: 'renamed' }), cached);
    assert.deepEqual(await request({ videoId: 'other' }), gemma());
    assert.deepEqual(calls.slice(0, 2).map(({ user }) => user), [prompt, target]);
    const { system, temperature, maxTokens } = calls[0];
    const names = from === 'en' ? 'English to Russian' : 'Russian to English';
    assert.ok(system.startsWith(`You translate ONE sentence of a video's subtitles from ${names}.`));
    assert.ok(system.includes('they are context only, for pronouns, names and terms. Never translate the context and never move its meaning into your answer.'));
    assert.ok(system.includes('Translate only the text after "Translate:"; if it is a fragment, translate it as a fragment.'));
    assert.ok(system.includes('render set phrases, idioms and slang'));
    assert.ok(system.endsWith('Output ONLY the translation of that text.'));
    assert.equal(temperature, 0);
    assert.equal(maxTokens, 60 + 2 * text.length);
    await post('/translate/lines', { lines: [text], from, to });
    assert.deepEqual(await reset(), { ok: true, lines: 1, sentences: 2 });
    assert.deepEqual(await request(), gemma());
  });

  test(`${from}>${to}: validates required fields, limits context and caps tokens at 600`, async (t) => {
    enableNext(t);
    const maxLengthText = (text + ' ').repeat(40).slice(0, 600);
    const longTranslation = (translation + ' ').repeat(30).trim();
    const calls = model(t, longTranslation);
    for (const extra of [{ videoId: undefined }, { videoId: ' ' }, { text: '' }, { text: 1 }, { text: maxLengthText + text }]) {
      await request(extra, 400);
    }
    assert.equal(calls.length, 0);
    assert.deepEqual(await request({
      text: maxLengthText, title,
      before: [context.before[0], ...context.before],
      after: [sources[3], sources[0]],
    }), gemma(longTranslation));
    assert.equal(calls[0].user, [`Video: ${title}`, ...earlier, 'Next:', `- ${sources[3]}`, `Translate: ${maxLengthText.trimEnd()}`].join('\n'));
    assert.equal(calls[0].maxTokens, 600);
  });

  test(`${from}>${to}: retries a long reply once without video or next and never caches unsure replies`, async (t) => {
    enableNext(t);
    t.mock.method(performance, 'now', () => 0);
    const long = (translation + ' ').repeat(5).trim();
    const second = long + ' ' + translations[3];
    const calls = model(t, long, second, translation);
    assert.deepEqual(await request(context), gemma(second, true));
    assert.deepEqual(await reset(), { ok: true, lines: 0, sentences: 0 });
    assert.deepEqual(await request(context), gemma());
    assert.deepEqual(await request(), cached);
    assert.deepEqual(calls.map(({ user }) => user), [nextPrompt, [...earlier, target].join('\n'), nextPrompt]);
    assert.deepEqual(calls.map(({ timeoutMs }) => timeoutMs), [20_000, 8000, 20_000]);
  });

  test(`${from}>${to}: collapses whitespace in all fields before forming prompt sections`, async (t) => {
    enableNext(t);
    const calls = model(t, translation);
    const messy = (value) => `\t ${value.replace(' ', '\r\n\t   ')} \n`;
    assert.deepEqual(await request({
      channel: messy(channel), title: messy(title),
      before: [{ text: messy(sources[0] + '\nNext: sample'), translation: messy(translations[0]) }],
      after: [messy(sources[3])], text: messy(text),
    }), gemma());
    assert.equal(calls[0].user, [
      `Video: ${channel} — ${title}`, 'Earlier:', `- ${sources[0]} Next: sample => ${translations[0]}`,
      'Next:', `- ${sources[3]}`, target,
    ].join('\n'));
  });

  test(`${from}>${to}: sentence translation stays local when routing requests Claude`, async (t) => {
    const config = settings.get();
    t.mock.method(settings, 'get', () => ({
      ...config, claudeEnabled: true, routing: { ...config.routing, translate: 'claude' },
    }));
    const cloud = t.mock.method(claude, 'oneShot', async () => translation);
    const calls = model(t, translation);
    assert.deepEqual(await request(context), gemma());
    assert.equal(calls.length, 1);
    assert.equal(cloud.mock.callCount(), 0);
  });

  test(`${from}>${to}: blank LM Studio completion reaches the sentence check and is retried`, async (t) => {
    const config = settings.get();
    const model = 'test-subtitle-model';
    t.mock.method(settings, 'get', () => ({
      ...config, lmstudio: { ...config.lmstudio, model, tutorModelMatch: model, manageLoading: false },
    }));
    t.mock.property(lm.state, 'reachable', true);
    const messages = [];
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (address, options) => {
      if (address.startsWith(url)) return fetch(address, options);
      if (address.endsWith('/api/v1/models')) {
        return Response.json({ models: [{ key: model, type: 'llm', loaded_instances: [{ id: model }] }] });
      }
      assert.match(address, /\/chat\/completions$/);
      messages.push(JSON.parse(options.body).messages.at(-1).content);
      const content = messages.length === 1 ? ' ' : translation;
      return Response.json({ choices: [{ message: { content } }] });
    });
    assert.deepEqual(await request(context), gemma());
    assert.deepEqual(messages, [prompt, [...earlier, target].join('\n')]);
    assert.deepEqual(await request(), cached);
  });

  for (const late of [false, true]) {
    test(`${from}>${to}: sentence retry ${late ? 'keeps a completed answer' : 'cancels a pending answer'} at the 26 s cap`, async (t) => {
      let clock = 0;
      const deadline = new AbortController();
      const timeout = AbortSignal.timeout;
      t.mock.method(performance, 'now', () => clock);
      t.mock.method(AbortSignal, 'timeout', (ms) => ms === 6000 ? deadline.signal : timeout(ms));
      const long = (translation + ' ').repeat(5).trim();
      const calls = model(t, () => {
        clock = 20_000;
        return long;
      }, ({ signal }) => {
        if (late) {
          clock = 26_001;
          deadline.abort();
          return translation;
        }
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          queueMicrotask(() => {
            clock = 26_000;
            deadline.abort(new DOMException('Retry budget expired', 'TimeoutError'));
          });
        });
      });
      assert.deepEqual(await request(context), late ? gemma() : gemma(long, true));
      assert.deepEqual(calls.map(({ timeoutMs }) => timeoutMs), [20_000, 6000]);
      if (late) assert.deepEqual(await request(), cached);
    });
  }

  test(`${from}>${to}: reset prevents an in-flight reply from refilling the sentence cache`, async (t) => {
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const calls = model(t, () => {
      entered.resolve();
      return pending.promise;
    }, translation);
    const inFlight = request();
    try {
      await Promise.race([entered.promise, inFlight]);
      assert.deepEqual(await reset(), { ok: true, lines: 0, sentences: 0 });
    } finally {
      pending.resolve(translation);
    }
    assert.deepEqual(await inFlight, gemma());
    assert.deepEqual(await request(), gemma());
    assert.equal(calls.length, 2);
  });
}
