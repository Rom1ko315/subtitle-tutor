'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { timing } = require('./translate-context.js');
const fixtures = require('./fixtures/translate-context.json');

const script = path.join(__dirname, 'translate-context.js');
const model = 'test-model';
const directions = [['en', 'ru'], ['ru', 'en']];

function fakeStudio() {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const [script, model, wrongModel, loaded, out] = process.argv.slice(1);
  const fixture = require(path.join(path.dirname(script), 'fixtures/translate-context.json'));
  const technicalFirstLines = Object.values(fixture).map(({ passage }) => passage[0].whisper);
  require('node:child_process').spawn = () => { throw new Error('Model management was invoked'); };

  globalThis.fetch = async (url, options) => {
    if (url === 'http://localhost:1234/api/v1/models') {
      assert.equal(options.method, undefined);
      return Response.json({ models: [{
        key: model, type: 'llm', loaded_instances: loaded === 'yes' ? [{ id: model, config: { context_length: 4096 } }] : [],
      }] });
    }
    assert.equal(url, 'http://localhost:1234/v1/chat/completions');
    assert.equal(options.method, 'POST');
    const request = JSON.parse(options.body);
    assert.equal(request.model, model);
    assert.equal(request.reasoning_effort, 'none');
    assert.equal(request.stream, false);
    assert.equal(request.temperature, 0);
    const [{ content: system }, { content: user }] = request.messages;
    const rows = user.split('\n');
    const target = rows.at(-1).match(/^Translate: (.+)$/)?.[1];
    let responseModel = model;
    // Echo the input to test wiring and parsing without relying on translation quality.
    let content = target ?? user;
    if (system.includes('Never merge lines') && technicalFirstLines.some((text) => rows[0] === `1. ${text}`)) {
      content = rows.slice(1).join('\n');
      if (wrongModel === 'yes' && rows.length === 2) responseModel = 'wrong-model';
    }
    return Response.json({
      model: responseModel,
      choices: [{ message: { content: '<think>recorded</think>' + content }, finish_reason: 'stop' }],
    });
  };
  require(script).main(['run', model, out]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => assert.equal(fs.existsSync(process.env.ST_DATA_DIR), false));
}

function runFake(out, { wrongModel = 'no', loaded = 'yes' } = {}) {
  return spawnSync(process.execPath, ['-e', `(${fakeStudio.toString()})()`, '--', script, model, wrongModel, loaded, out], { encoding: 'utf8' });
}

function tempDir(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-test-context-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

test('real router paths, historical batching, prompts, retries and Markdown for both directions', (t) => {
  const out = path.join(tempDir(t), 'run.json');
  const run = runFake(out);
  assert.equal(run.status, 0, run.stderr);
  const capture = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(capture.model, model);
  assert.equal(capture.warmup.attempts[0].responseModel, model);

  for (const [from, to] of directions) {
    const { lines, sentences } = capture.directions[`${from}>${to}`];
    const fixture = fixtures[from];
    const old = lines.whisper['old-lines'];
    const current = lines.whisper['new-lines'];
    assert.equal(old[0].result.length, 5);
    assert.deepEqual(old.flatMap(({ result }) => result), fixture.passage.map(({ whisper }) => whisper));
    assert.equal(old[1].input.droppedBefore, fixture.passage[4].whisper);
    assert.match(old[0].attempts[0].messages[0].content, /use the neighbours as context/);
    assert.ok(!old[1].attempts[0].messages[1].content.includes(old[1].input.droppedBefore));
    assert.ok(current[1].attempts[0].messages[1].content.includes(old[1].input.droppedBefore));
    assert.equal(current[0].input.lines.length, 5);
    assert.ok(current[0].attempts[0].messages[1].content.includes(fixture.passage[6].whisper));
    assert.equal(current[0].retries, 1);
    assert.deepEqual(current[0].unsure, [0]);
    assert.equal(current[0].result[0], '');
    for (const attempt of current[0].attempts) {
      assert.deepEqual(attempt.request.messages, attempt.messages);
      assert.match(attempt.raw, /^<think>recorded<\/think>/);
      assert.ok(attempt.ms >= 0 && attempt.httpMs >= 0);
      assert.equal(attempt.responseModel, model);
    }
    assert.ok(lines.punctuated['old-lines'][0].input.lines[0].includes('.'));
    assert.deepEqual(lines.idioms['old-lines'].flatMap(({ result }) => result), fixture.idioms.map(({ text }) => text));
    assert.ok(lines.idioms['new-lines'].length > 0);
    assert.ok(sentences.idioms.variants.video.length > 0);

    const variants = sentences.punctuated.variants;
    assert.equal(variants.video.length, variants['no-video'].length);
    assert.equal(variants.video.length, variants['video-next'].length);
    const prompt = (variant, i) => variants[variant][i].attempts[0].messages[1].content;
    assert.match(prompt('video', 1), /^Video: .+\nEarlier:/);
    assert.match(prompt('no-video', 1), /^Earlier:/);
    assert.doesNotMatch(prompt('video', 1), /\nNext:/);
    assert.doesNotMatch(prompt('no-video', 1), /\nNext:/);
    assert.match(prompt('video-next', 1), /\nNext:\n- /);
    assert.doesNotMatch(prompt('video-next', variants['video-next'].length - 1), /\nNext:/);
    assert.ok(sentences.punctuated.cues[0].end > sentences.punctuated.cues[1].start);
    assert.ok(variants.video.every(({ input, result }) => result === input.text));
  }

  const secondFile = path.join(path.dirname(out), 'other.json');
  fs.writeFileSync(secondFile, JSON.stringify({ ...capture, model: 'second-model' }));
  const table = spawnSync(process.execPath, [script, 'table', out, secondFile], { encoding: 'utf8' });
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /test-model · old-lines.*test-model · new-lines.*second-model · old-lines.*second-model · new-lines/);
  assert.match(table.stdout, /test-model · old-lines.*test-model · video.*second-model · old-lines.*second-model · video/);
  assert.match(table.stdout, /en → ru/);
  assert.match(table.stdout, /ru → en/);
  assert.match(table.stdout, /video-next/);
  assert.match(table.stdout, /1× \| 1\.5×/);
  assert.match(table.stdout, /∅ ⚠/);
});

test('run rejects an unloaded key and a wrong response model even inside a router retry', (t) => {
  const out = path.join(tempDir(t), 'run.json');
  for (const [options, error] of [
    [{ loaded: 'no' }, /Load the exact LM Studio model key "test-model"/],
    [{ wrongModel: 'yes' }, /Expected LM Studio model "test-model", got "wrong-model"/],
  ]) {
    const run = runFake(out, options);
    assert.equal(run.status, 1);
    assert.match(run.stderr, error);
    assert.equal(fs.existsSync(out), false);
  }
});

test('timing counts overlapping speech once, charges retries and checks both playback rates', () => {
  const cues = [{ start: 0, end: 15 }, { start: 10, end: 20 }, { start: 30, end: 40 }];
  const requests = [
    { input: { start: 0 }, ms: 16000, retries: 1, result: 'one', unsure: false },
    { input: { start: 30 }, ms: 16000, retries: 0, result: 'two', unsure: false },
  ];
  assert.deepEqual(timing(cues, requests), {
    sentencesPerSpeechMinute: 4, meanMs: 16000, maxMs: 16000, modelSecondsPerVideoMinute: 48,
    at1x: { keepsAhead: true, late: 0, unsure: 0 },
    at1_5x: { keepsAhead: false, late: 0, unsure: 0 },
  });
  const late = [{ ...requests[0], ms: 40_001, unsure: true }];
  assert.deepEqual(timing(cues, late).at1_5x, { keepsAhead: false, late: 1, unsure: 1 });
});
