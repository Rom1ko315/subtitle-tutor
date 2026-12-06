'use strict';
// File fingerprint shared with the extension (extension/fingerprint.js implements the same algorithm):
// sha256( "<size>|" + first 1 MiB + middle 1 MiB + last 1 MiB ), first 24 hex chars.
// Fast for multi-GB files and stable across renames/moves.
const crypto = require('crypto');
const fs = require('fs');

const CHUNK = 1024 * 1024;

function ranges(size) {
  if (size <= 3 * CHUNK) return [[0, size]];
  const mid = Math.floor(size / 2) - CHUNK / 2;
  return [[0, CHUNK], [mid, mid + CHUNK], [size - CHUNK, size]];
}

async function fingerprint(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const h = crypto.createHash('sha256');
    h.update(`${size}|`);
    for (const [a, b] of ranges(size)) {
      const buf = Buffer.alloc(b - a);
      await fh.read(buf, 0, buf.length, a);
      h.update(buf);
    }
    return { hash: h.digest('hex').slice(0, 24), size };
  } finally {
    await fh.close();
  }
}

module.exports = { fingerprint, ranges, CHUNK };
