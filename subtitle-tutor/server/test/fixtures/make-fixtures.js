'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SENTENCE = 'The quick brown fox jumps over the lazy dog. We are testing the speech recognizer today.';

function makeFixtures() {
  const serverDir = path.resolve(__dirname, '../..');
  const python = path.join(serverDir, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  const voice = path.join(serverDir, 'models', 'piper', 'en_US-lessac-medium.onnx');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-fixtures-'));
  const raw = path.join(tmp, 'piper.wav');
  const wav = path.join(tmp, 'en-short.wav');
  const mp4 = path.join(tmp, 'en-short.mp4');
  const synthesize = [
    'import sys, wave',
    'from piper import PiperVoice, SynthesisConfig',
    'voice = PiperVoice.load(sys.argv[1])',
    'with wave.open(sys.argv[2], "wb") as out:',
    '    voice.synthesize_wav(sys.argv[3], out, syn_config=SynthesisConfig(length_scale=1.45, noise_scale=0, noise_w_scale=0))',
  ].join('\n');
  const options = { stdio: 'inherit', windowsHide: true };
  const ffmpegArgs = ['-nostdin', '-hide_banner', '-loglevel', 'error'];
  try {
    execFileSync(python, ['-c', synthesize, voice, raw, SENTENCE], options);
    execFileSync('ffmpeg', [...ffmpegArgs, '-i', raw, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], options);
    execFileSync('ffmpeg', [
      ...ffmpegArgs, '-i', wav, '-vn', '-c:a', 'aac', '-b:a', '64k', '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '2000000', mp4,
    ], options);
    fs.copyFileSync(wav, path.join(__dirname, 'en-short.wav'));
    fs.copyFileSync(mp4, path.join(__dirname, 'en-short.mp4'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) makeFixtures();

module.exports = { SENTENCE };
