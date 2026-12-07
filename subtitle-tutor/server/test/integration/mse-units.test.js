'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { createMseSplitter } = require('../../../extension/lib/mse-units.js');
const media = require('../../local/media');

const RATE = 16000;
const sources = [
  ['WebM/Opus', 'audio/webm; codecs="opus"', path.resolve(__dirname, '../../../e2e/pages/media/en-short.webm'), 'webm'],
  ['fragmented AAC', 'audio/mp4; codecs="mp4a.40.2"', path.join(__dirname, '../fixtures/en-short.mp4'), 'mp4'],
];

// The same way stream-asr.js decodes a pushed fragment: init + unit in one file.
function decode(dir, ext, init, data) {
  const file = path.join(dir, `unit.${ext}`);
  fs.writeFileSync(file, Buffer.concat([init, data]));
  const r = spawnSync(media.ffmpeg(), ['-nostdin', '-hide_banner', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true, maxBuffer: 64 << 20 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout.length / 2 / RATE;
}

for (const [name, mime, file, ext] of sources) {
  test(`${name} cut from small appends decodes unit by unit with matching durations`, () => {
    const bytes = fs.readFileSync(file);
    const splitter = createMseSplitter(mime);
    let init = null;
    const units = [];
    for (let i = 0, k = 0; i < bytes.length; k++) {
      const size = [1205, 9177, 13, 4096][k % 4];
      const r = splitter.push(new Uint8Array(bytes.subarray(i, i + size)), 0);
      if (r.init) init = Buffer.from(r.init);
      units.push(...r.units);
      i += size;
    }
    assert.ok(init && units.length >= 2);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-units-'));
    try {
      for (const u of units) {
        const seconds = decode(dir, ext, init, Buffer.from(u.data));
        assert.ok(Math.abs(seconds - (u.end - u.start)) < 0.1, `${u.start}-${u.end}: decoded ${seconds}s`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
