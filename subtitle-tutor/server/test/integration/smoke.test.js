'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { SENTENCE } = require('../fixtures/make-fixtures');
const { splitMp4 } = require('../helpers/mp4');
const { startServer } = require('../helpers/server');

const fixtures = path.join(__dirname, '../fixtures');
const words = (text) => text.toLowerCase().match(/[a-z0-9]+/g) || [];
const expected = words(SENTENCE);

function assertOverlap(text, threshold) {
  const found = words(text);
  let matches = 0;
  for (const word of expected) {
    const index = found.indexOf(word);
    if (index >= 0) {
      matches++;
      found.splice(index, 1);
    }
  }
  assert.ok(matches / expected.length >= threshold, `${matches}/${expected.length} words matched: ${text}`);
}

async function request(url, route, options = {}, timeout = 5000) {
  const response = await fetch(url + route, { ...options, signal: AbortSignal.timeout(Math.ceil(timeout)) });
  const body = await response.json();
  assert.equal(response.status, 200, `${route}: ${JSON.stringify(body)}`);
  return body;
}

function post(url, route, body, timeout) {
  return request(url, route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, timeout);
}

async function whisperUnavailable(url) {
  const deadline = performance.now() + 60000;
  while (performance.now() < deadline) {
    const { whisper } = await request(url, '/status', {}, Math.max(1, Math.min(5000, deadline - performance.now())));
    if (whisper.status === 'ready') {
      return whisper.device === 'cuda' ? null : `CUDA unavailable: Whisper started on ${whisper.device}`;
    }
    if (whisper.status === 'error') return `Whisper failed to start: ${whisper.error}`;
    await delay(Math.max(0, Math.min(250, deadline - performance.now())));
  }
  return 'Whisper did not become ready in 60 s';
}

test('isolated Subtitle Tutor server smoke', async (t) => {
  const { url, stop } = await startServer();
  t.after(stop);

  await t.test('GET /health', async () => {
    assert.equal((await request(url, '/health')).ok, true);
  });

  const skip = await whisperUnavailable(url);
  await t.test('POST /transcribe recognizes the WAV', { skip: skip || false }, async () => {
    const audio = await fs.readFile(path.join(fixtures, 'en-short.wav'));
    const started = performance.now();
    const result = await request(url, '/transcribe?source=tab&lang=en', {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body: audio,
    }, 60000);
    assert.ok(Number.isFinite(result.elapsed_s) && result.elapsed_s >= 0, 'missing Whisper timing');
    console.log(`/transcribe: Whisper ${Math.round(result.elapsed_s * 1000)} ms, HTTP ${Math.round(performance.now() - started)} ms`);
    assertOverlap(result.text, 0.7);
  });

  await t.test('POST /stream/push, /stream/tick and /stream/stop recognize fragmented AAC', { skip: skip || false }, async () => {
    const { init, fragments, duration } = splitMp4(await fs.readFile(path.join(fixtures, 'en-short.mp4')));
    const videoId = 'smoke-en-short';
    const started = performance.now();
    try {
      for (const [i, { start, end, data }] of fragments.entries()) {
        const reply = await post(url, '/stream/push', {
          videoId, sb: 1, mime: 'audio/mp4; codecs="mp4a.40.2"', start, end,
          init: i === 0 ? init.toString('base64') : undefined, reuseInit: i > 0, data: data.toString('base64'),
        }, 30000);
        assert.equal(reply.ok, true);
        assert.equal(reply.skipped, undefined);
      }

      const deadline = performance.now() + 60000;
      let lines = [];
      for (let seconds = 0; performance.now() < deadline; seconds++) {
        const tickAt = performance.now();
        const result = await post(url, '/stream/tick', {
          videoId, t: seconds, paused: false, rate: 1, since: 0,
        }, Math.max(1, Math.min(5000, deadline - tickAt)));
        assert.notEqual(result.status, 'error', result.error);
        lines = result.lines || [];
        if (lines.length) break;
        await delay(Math.max(0, Math.min(tickAt + 1000, deadline) - performance.now()));
      }
      assert.ok(lines.length >= 1, 'No stream line arrived within 60 s of polling');
      console.log(`/stream: first line in ${Math.round(performance.now() - started)} ms from first push`);
      for (const { start, end } of lines) {
        assert.ok(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start && end <= duration + 1,
          `line [${start}, ${end}] outside [0, ${duration + 1}]`);
      }
      assertOverlap(lines.map((line) => line.text).join(' '), 0.5);
    } finally {
      assert.equal((await post(url, '/stream/stop', { videoId })).ok, true);
    }
  });
});
