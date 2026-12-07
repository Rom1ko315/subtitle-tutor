'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { queueResponseAction } = require('../../extension/lib/queue-response');

test('successful HTTP responses acknowledge the queued request', () => {
  for (const status of [200, 201, 204, 299]) assert.equal(queueResponseAction(status), 'ok');
});

test('client errors discard the queued request', () => {
  for (const status of [400, 403, 408, 413, 429, 499]) assert.equal(queueResponseAction(status), 'drop');
});

test('network failures, timeouts and server errors leave the request queued', () => {
  for (const status of [undefined, 0, 500, 503, 504, 599]) assert.equal(queueResponseAction(status), 'retry');
});
