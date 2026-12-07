'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const { isAllowedHost, isAllowedOrigin } = require('../cors');

const [allowedId] = config.server.allowedExtensionIds;
const allowedOrigin = `chrome-extension://${allowedId}`;

test('allows only the two loopback hosts with the listener port', () => {
  for (const host of ['127.0.0.1:49152', 'localhost:49152']) {
    assert.equal(isAllowedHost(host, 49152), true);
  }
  for (const host of [undefined, 'localhost', '127.0.0.1:8765', 'localhost:0', 'localhost:049152',
    'localhost.example.test:49152', 'example.test:49152', '[::1]:49152']) {
    assert.equal(isAllowedHost(host, 49152), false, String(host));
  }
  assert.equal(isAllowedHost('localhost:0', 0), false);
});

test('allows requests without an Origin header', () => {
  assert.equal(isAllowedOrigin(undefined, config), true);
});

test('allows the configured extension origin', () => {
  assert.equal(isAllowedOrigin(allowedOrigin, config), true);
});

test('rejects another Chrome extension origin', () => {
  const otherId = (allowedId[0] === 'a' ? 'b' : 'a') + allowedId.slice(1);
  assert.equal(isAllowedOrigin(`chrome-extension://${otherId}`, config), false);
});

test('rejects an HTTPS origin', () => {
  assert.equal(isAllowedOrigin('https://evil.com', config), false);
});

test('rejects extension origins when the allowlist is empty or missing', () => {
  assert.equal(isAllowedOrigin(allowedOrigin, { server: { allowedExtensionIds: [] } }), false);
  assert.equal(isAllowedOrigin(allowedOrigin, { server: {} }), false);
});
