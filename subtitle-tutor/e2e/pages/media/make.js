const { execFileSync } = require('node:child_process');
const path = require('node:path');

const source = path.resolve(__dirname, '../../../server/test/fixtures/en-short.wav');
const output = path.join(__dirname, 'en-short.webm');
execFileSync(process.env.FFMPEG || 'ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
  '-stream_loop', '-1', '-i', source, '-t', '24',
  '-c:a', 'libopus', '-b:a', '24k', '-f', 'webm', output,
], { stdio: 'inherit' });
