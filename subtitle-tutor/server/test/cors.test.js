'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const config = require('../config.json');
const { isAllowedOrigin } = require('../cors');

const [allowedId] = config.server.allowedExtensionIds;
const allowedOrigin = `chrome-extension://${allowedId}`;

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
