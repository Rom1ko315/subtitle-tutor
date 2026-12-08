'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const { once } = require('node:events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-quiet-'));
process.env.ST_DATA_DIR = tmp;
process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
process.env.ST_LOG_DIR = path.join(tmp, 'logs');

const { app } = require('../server');
const settings = require('../settings');
const store = require('../learning/db');
const passive = require('../learning/passive');
const recheck = require('../learning/recheck');
const router = require('../router');
const claude = require('../claude');
const lm = require('../lmstudio');
const { replySchema, tutorSystemPrompt } = require('../prompts');

let server;
let url;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  store.db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function request(route, body) {
  const options = { signal: AbortSignal.timeout(5000) };
  if (body !== undefined) {
    options.method = 'POST';
    options.headers = { 'content-type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url + route, options);
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  return data;
}

test('GET /settings exposes the quiet defaults (pool highlight on, level underline off)', async () => {
  assert.deepEqual((await request('/settings')).features, {
    companionMode: false,
    proactive: false,
    assessment: false,
    recheck: false,
    quiz: false,
    evalTracking: false,
    dualSubtitles: false,
    poolHighlight: true,
    levelUnderline: false,
  });
});

test('quiet profile initializes once, skips rechecks and keeps manual choices', async () => {
  assert.equal(store.getProfile('en'), null);
  const first = await request('/learning/profile');
  assert.equal(first.recheck, null);
  assert.equal(first.lastChange, null);
  assert.equal(first.test, null);
  assert.equal(first.profile.source, 'self');
  assert.equal(first.profile.overallValue, 3.5);
  assert.equal(store.getProfile('en').overall, 3.5);
  assert.deepEqual(store.assessments('en'), []);
  assert.deepEqual(await request('/learning/profile'), first);

  const manual = await request('/learning/self', { choice: 'nosubs' });
  assert.equal(manual.profile.overallValue, 4.5);
  store.updateProfile('en', { offers: { lastChange: { seen: false, changes: [] } } });
  const current = await request('/learning/profile');
  assert.equal(current.profile.overallValue, 4.5);
  assert.equal(current.recheck, null);
  assert.equal(current.lastChange, null);
  assert.equal(store.getProfile('en').offers.lastChange.seen, false);

  store.updateProfile('en', { source: 'test' });
  const override = await request('/learning/self', { choice: 'simple', force: true });
  assert.equal(override.profile.source, 'self');
  assert.equal(override.profile.overallValue, 2);
});

test('quiet chat prompt and schema omit learner evaluation', () => {
  const input = { nativeLang: 'ru', targetLang: 'en' };
  const profile = '[LEARNER PROFILE]';
  const disabled = { evalTracking: false, assessment: false };
  assert.doesNotMatch(tutorSystemPrompt('ru', 'en', profile, disabled), /"eval"|LEARNER PROFILE/);
  assert.doesNotMatch(router.tutorPrompt(input), /"eval"|LEARNER PROFILE/);
  const schema = replySchema(disabled);
  assert.equal(Object.hasOwn(schema.properties, 'eval'), false);
  assert.equal(schema.properties.actions.items.properties.type.enum.includes('open_assessment'), false);
  assert.match(tutorSystemPrompt('ru', 'en', profile, { evalTracking: true }), /"eval"/);
  assert.ok(replySchema({ evalTracking: true, assessment: true }).properties.eval);
});

test('POST /proactive skips model work while disabled', async (t) => {
  const proactive = t.mock.method(router, 'proactive', async () => { throw new Error('proactive ran'); });
  assert.deepEqual(await request('/proactive', { trigger: 'timer' }), { skipped: true });
  assert.equal(proactive.mock.callCount(), 0);
});

test('enabled proactive and assessment flags restore their routes', async (t) => {
  const config = settings.get();
  t.mock.method(settings, 'get', () => ({
    ...config,
    features: { ...config.features, proactive: true, assessment: true },
  }));
  const expected = { provider: 'gemma', ms: 1, show: 'A question about the video' };
  const proactive = t.mock.method(router, 'proactive', async () => expected);
  const reply = await request('/proactive', { trigger: 'timer', videoId: 'enabled-proactive' });
  assert.equal(proactive.mock.callCount(), 1);
  assert.equal(proactive.mock.calls[0].arguments[0].videoId, 'enabled-proactive');
  assert.deepEqual(reply, { ...expected, localStatus: router.localStatus() });
  assert.deepEqual(await request('/assess/status'), { inProgress: false });
});

test('quiet chat does not log evaluations or open a level check', async (t) => {
  const recordEval = t.mock.method(passive, 'recordEval', () => {});
  const noteUtterance = t.mock.method(passive, 'noteUtterance', () => {});
  const evaluate = t.mock.method(recheck, 'evaluate', () => ({}));
  t.mock.method(lm, 'chat', async (messages, options) => {
    assert.doesNotMatch(messages[0].content, /"eval"|LEARNER PROFILE/);
    assert.equal(options.role, 'tutor');
    return { text: JSON.stringify({
      say: [{ lang: 'en', text: 'Let’s keep chatting.' }],
      show: 'Let’s keep chatting.',
      eval: { correct: true },
      actions: [{ type: 'open_assessment' }],
    }) };
  });
  const reply = await request('/chat', { message: 'check my level', videoId: 'quiet-chat' });
  assert.deepEqual(reply.actions, []);
  assert.equal(recordEval.mock.callCount(), 0);
  assert.equal(noteUtterance.mock.callCount(), 0);
  assert.equal(evaluate.mock.callCount(), 0);
});

test('single-line translation uses the local model and has no Claude fallback', async (t) => {
  const oneShot = t.mock.method(claude, 'oneShot', async () => '1. unexpected fallback');
  t.mock.method(lm, 'chat', async (_messages, _options) => ({ text: '1. Привет' }));
  const result = await request('/translate/lines', { lines: ['Hello'], from: 'en', to: 'ru' });
  assert.equal(result.provider, 'gemma');
  assert.deepEqual(result.lines, ['Привет']);

  lm.chat.mock.mockImplementation(async () => { throw new Error('test LM Studio unavailable'); });
  await assert.rejects(router.translateLines({ lines: ['Bye'], from: 'en', to: 'ru' }), {
    code: 'local_failed', status: 502, detail: 'test LM Studio unavailable',
  });
  assert.equal(oneShot.mock.callCount(), 0);
});
