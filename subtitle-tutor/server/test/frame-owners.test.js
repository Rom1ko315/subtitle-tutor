'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { FRAME_LEASE_MS, selectFrameOwners } = require('../../extension/lib/frame-owners');

test('elects separate watch and subtitle owners and expires old candidates', () => {
  const candidates = new Map([
    [1, { frame: { frameId: 1 }, score: 100, subtitleScore: 100, seen: 999 }],
    [2, { frame: { frameId: 2 }, score: 7, subtitleScore: 7, seen: 1000 }],
    [3, { frame: { frameId: 3 }, score: 0, subtitleScore: 9, seen: 1000 }],
  ]);
  const now = 1000 + FRAME_LEASE_MS;
  assert.deepEqual(selectFrameOwners(candidates, 0, 0, now), {
    watch: { frameId: 2 }, subtitles: { frameId: 3 }, expired: [1],
  });
  assert.deepEqual(selectFrameOwners(candidates, 7, 9, now), {
    watch: null, subtitles: null, expired: [1],
  });
});
