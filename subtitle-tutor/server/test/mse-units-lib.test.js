const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMseSplitter } = require('../../extension/lib/mse-units.js');
const { splitMp4 } = require('./helpers/mp4');

const webm = fs.readFileSync(path.resolve(__dirname, '../../e2e/pages/media/en-short.webm'));
const mp4 = fs.readFileSync(path.join(__dirname, 'fixtures', 'en-short.mp4'));
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];

// Uneven appends like a streaming player's: they cut elements anywhere.
function chunks(buffer, k0 = 0) {
  const out = [];
  for (let i = 0, k = k0; i < buffer.length; k++) {
    const size = [1, 7, 300, 1205, 4096, 9177, 13][k % 7];
    out.push(new Uint8Array(buffer.subarray(i, i + size)));
    i += size;
  }
  return out;
}

function feed(splitter, parts, offset = 0) {
  let init = null;
  const units = [];
  for (const part of parts) {
    const r = splitter.push(part, offset);
    if (r.init) init = r.init;
    units.push(...r.units);
  }
  return { init, units };
}

const startsWith = (u8, bytes) => bytes.every((b, i) => u8[i] === b);

test('only audio WebM and MP4 buffers are split', () => {
  assert.ok(createMseSplitter('audio/webm; codecs="opus"'));
  assert.ok(createMseSplitter('audio/mp4; codecs="mp4a.40.2"'));
  assert.equal(createMseSplitter('audio/mpeg'), null);
});

test('WebM appended in arbitrary pieces comes out as the init segment and whole timed clusters', () => {
  const whole = feed(createMseSplitter('audio/webm'), [new Uint8Array(webm)]);
  const pieces = feed(createMseSplitter('audio/webm'), chunks(webm));
  assert.ok(whole.init && whole.init.length > 0);
  assert.deepEqual(pieces.init, whole.init);
  assert.ok(startsWith(whole.init, [0x1a, 0x45, 0xdf, 0xa3]));
  assert.ok(whole.units.length >= 2);
  assert.equal(pieces.units.length, whole.units.length);
  pieces.units.forEach((u, i) => {
    assert.deepEqual(u, whole.units[i]);
    assert.ok(startsWith(u.data, CLUSTER));
    assert.ok(u.end > u.start);
    if (i) assert.ok(Math.abs(u.start - pieces.units[i - 1].end) < 0.03, `gap before unit ${i}`);
  });
  assert.ok(Math.abs(pieces.units[0].start) < 0.03);
  assert.ok(Math.abs(pieces.units.at(-1).end - 24) < 0.1, `ends at ${pieces.units.at(-1).end}`);
});

test('the SourceBuffer timestampOffset moves the unit times', () => {
  const plain = feed(createMseSplitter('audio/webm'), [new Uint8Array(webm)]);
  const moved = feed(createMseSplitter('audio/webm'), [new Uint8Array(webm)], 100);
  assert.ok(Math.abs(moved.units[1].start - plain.units[1].start - 100) < 1e-9);
});

test('fragmented MP4 appended in pieces comes out as moof+mdat units with the box times', () => {
  const expected = splitMp4(mp4);
  const { init, units } = feed(createMseSplitter('audio/mp4'), chunks(mp4));
  assert.deepEqual(Buffer.from(init), expected.init);
  assert.equal(units.length, expected.fragments.length);
  units.forEach((u, i) => {
    assert.deepEqual(Buffer.from(u.data), expected.fragments[i].data);
    assert.ok(Math.abs(u.start - expected.fragments[i].start) < 1e-9);
    assert.ok(Math.abs(u.end - expected.fragments[i].end) < 1e-9);
  });
});

test('reset drops a partial unit and the stream continues from the next one', () => {
  const ref = feed(createMseSplitter('audio/webm'), [new Uint8Array(webm)]);
  const splitter = createMseSplitter('audio/webm');
  const firstCluster = webm.indexOf(Buffer.from(CLUSTER));
  const secondCluster = webm.indexOf(Buffer.from(CLUSTER), firstCluster + 4);
  feed(splitter, [new Uint8Array(webm.subarray(0, firstCluster + 500))]);
  splitter.reset();
  const after = feed(splitter, chunks(webm.subarray(secondCluster)));
  assert.deepEqual(after.units, ref.units.slice(1));
});

test('an append that opens a new cluster discards an unfinished one (a seek without abort)', () => {
  const ref = feed(createMseSplitter('audio/webm'), [new Uint8Array(webm)]);
  const splitter = createMseSplitter('audio/webm');
  const firstCluster = webm.indexOf(Buffer.from(CLUSTER));
  const secondCluster = webm.indexOf(Buffer.from(CLUSTER), firstCluster + 4);
  feed(splitter, [new Uint8Array(webm.subarray(0, firstCluster + 500))]);
  // the player's first append after a seek holds at least the cluster header
  const after = feed(splitter, chunks(webm.subarray(secondCluster), 3));
  assert.deepEqual(after.units, ref.units.slice(1));
});

test('nothing is cut out before the init segment is known', () => {
  const firstCluster = webm.indexOf(Buffer.from(CLUSTER));
  const { init, units } = feed(createMseSplitter('audio/webm'), chunks(webm.subarray(firstCluster)));
  assert.equal(init, null);
  assert.equal(units.length, 0);
});
