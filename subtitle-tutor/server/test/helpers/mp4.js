'use strict';

const assert = require('node:assert/strict');

// The small audio-only FFmpeg fixture uses ordinary 32-bit box sizes.
function boxes(buffer) {
  const result = [];
  for (let offset = 0; offset < buffer.length;) {
    assert.ok(offset + 8 <= buffer.length, 'incomplete MP4 box header');
    const size = buffer.readUInt32BE(offset);
    assert.ok(size >= 8 && offset + size <= buffer.length, 'invalid MP4 box size');
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    result.push({ type, bytes: buffer.subarray(offset, offset + size) });
    offset += size;
  }
  return result;
}

function payload(buffer, type) {
  const box = boxes(buffer).find((box) => box.type === type);
  assert.ok(box, `missing ${type} box`);
  return box.bytes.subarray(8);
}

function fragmentTiming(moof, scale) {
  const traf = payload(moof.subarray(8), 'traf');
  const tfdt = payload(traf, 'tfdt');
  const start = tfdt[0] === 1 ? Number(tfdt.readBigUInt64BE(4)) : tfdt.readUInt32BE(4);
  const tfhd = payload(traf, 'tfhd');
  const headerFlags = tfhd.readUIntBE(1, 3);
  const durationOffset = 8 + (headerFlags & 1 ? 8 : 0) + (headerFlags & 2 ? 4 : 0);

  const trun = payload(traf, 'trun');
  const flags = trun.readUIntBE(1, 3);
  const count = trun.readUInt32BE(4);
  let duration = 0;
  if (flags & 0x100) {
    const first = 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
    const stride = 4 + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0) + (flags & 0x800 ? 4 : 0);
    for (let i = 0; i < count; i++) duration += trun.readUInt32BE(first + i * stride);
  } else {
    assert.ok(headerFlags & 8, 'missing default sample duration');
    duration = count * tfhd.readUInt32BE(durationOffset);
  }
  assert.ok(duration > 0, 'empty MP4 fragment');
  return { start: start / scale, end: (start + duration) / scale };
}

function splitMp4(buffer) {
  const [ftyp, moov, ...rest] = boxes(buffer);
  assert.equal(ftyp?.type, 'ftyp');
  assert.equal(moov?.type, 'moov');
  const trak = payload(moov.bytes.subarray(8), 'trak');
  const mdhd = payload(payload(trak, 'mdia'), 'mdhd');
  const scale = mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12);
  assert.ok(scale > 0, 'invalid audio timescale');
  const fragments = [];
  for (let i = 0; i < rest.length; i += 2) {
    const [moof, mdat] = [rest[i], rest[i + 1]];
    if (moof.type === 'mfra' && i === rest.length - 1) break;
    assert.equal(moof.type, 'moof');
    assert.equal(mdat?.type, 'mdat');
    fragments.push({ ...fragmentTiming(moof.bytes, scale), data: Buffer.concat([moof.bytes, mdat.bytes]) });
  }
  assert.ok(fragments.length > 0, 'missing MP4 fragments');
  return { init: Buffer.concat([ftyp.bytes, moov.bytes]), fragments, duration: fragments.at(-1).end };
}

module.exports = { splitMp4 };
