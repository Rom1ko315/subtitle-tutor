'use strict';
// ffprobe/ffmpeg helpers for local video files: probing, playback decision, keyframe lookup,
// on-the-fly remux/transcode to fragmented MP4, and Range-capable direct file serving.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../settings');
const log = require('../log').logger('media');

function findTool(name) {
  const c = (settings.get().local || {})[name];
  if (c) return c;
  const exe = process.platform === 'win32' ? name + '.exe' : name;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  const winget = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', exe);
  return fs.existsSync(winget) ? winget : name;
}
const ffmpeg = () => findTool('ffmpeg');
const ffprobe = () => findTool('ffprobe');

function run(cmd, args, { timeoutMs = 60000, maxBuffer = 64 * 1024 * 1024, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs, maxBuffer, encoding }, (err, stdout, stderr) => {
      if (err) {
        if (err.code === 'ENOENT') return reject(new Error(`${path.basename(cmd)} не найден. Установите ffmpeg: winget install Gyan.FFmpeg`));
        return reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim().slice(-400)}`));
      }
      resolve(stdout);
    });
  });
}

// Codecs Chrome decodes natively.
const VIDEO_OK = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
const AUDIO_OK = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
// Only AAC is copied into the fragmented MP4 as is; MP3/FLAC/Opus-in-MP4 support differs between
// Chrome builds, so everything else is re-encoded to AAC (cheap compared to video).
const AUDIO_COPY_TO_MP4 = new Set(['aac']);
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

const LANG3 = { rus: 'ru', ru: 'ru', eng: 'en', en: 'en', ukr: 'uk', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', spa: 'es', jpn: 'ja' };
function lang2(tag) {
  if (!tag) return '';
  const t = String(tag).toLowerCase();
  return LANG3[t] || t.slice(0, 2);
}

async function probe(file) {
  const out = await run(ffprobe(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 30000 });
  const j = JSON.parse(out);
  const streams = j.streams || [];
  const fmt = j.format || {};
  const video = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const audio = streams.filter((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle');
  const tags = (s) => s.tags || {};
  const info = {
    container: fmt.format_name || '',
    duration: Number(fmt.duration) || Number(video && video.duration) || 0,
    size: Number(fmt.size) || 0,
    bitRate: Number(fmt.bit_rate) || 0,
    video: video
      ? { codec: video.codec_name, width: video.width, height: video.height, fps: video.avg_frame_rate, playable: VIDEO_OK.has(video.codec_name) }
      : null,
    audio: audio.map((s, i) => ({
      index: i, // 0-based index among audio streams (ffmpeg -map 0:a:i)
      codec: s.codec_name,
      channels: s.channels,
      lang: lang2(tags(s).language),
      title: tags(s).title || '',
      default: !!(s.disposition && s.disposition.default),
      playable: AUDIO_OK.has(s.codec_name),
    })),
    subtitles: subs.map((s, i) => ({
      index: i,
      codec: s.codec_name,
      lang: lang2(tags(s).language),
      title: tags(s).title || '',
      text: TEXT_SUBS.has(s.codec_name),
      // many releases mark forced tracks only in the title
      forced: !!(s.disposition && s.disposition.forced) || /forced|форсир/i.test(tags(s).title || ''),
    })),
  };
  info.playback = decidePlayback(info, file);
  return info;
}

function decidePlayback(info, file) {
  const ext = path.extname(file).toLowerCase();
  const c = info.container;
  const v = info.video;
  const reasons = [];
  if (!v) reasons.push('нет видеодорожки');
  else if (!v.playable) reasons.push(`видео ${v.codec} браузер не декодирует`);
  const mp4ish = /mp4|mov|m4a|3gp/.test(c) && ['.mp4', '.m4v', '.mov'].includes(ext);
  const webm = /webm/.test(c) && ext === '.webm';
  if (!mp4ish && !webm) reasons.push(`контейнер ${ext || c}`);
  const a = info.audio;
  if (a.some((x) => !x.playable)) reasons.push(`звук ${a.filter((x) => !x.playable).map((x) => x.codec).join(', ')}`);
  if (a.length > 1) reasons.push(`${a.length} аудиодорожки`);
  const direct = reasons.length === 0;
  return {
    mode: direct ? 'direct' : 'stream',
    reason: reasons.join('; '),
    videoCopy: !!(v && v.playable),
  };
}

// Latest keyframe at or before t (seconds), so `-ss K -c:v copy` starts exactly at K.
async function keyframeBefore(file, t) {
  if (t <= 0.5) return 0;
  const from = Math.max(0, t - 20);
  try {
    const out = await run(
      ffprobe(),
      ['-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey', '-show_entries', 'frame=pts_time,best_effort_timestamp_time', '-of', 'csv=p=0', '-read_intervals', `${from.toFixed(3)}%${(t + 0.05).toFixed(3)}`, file],
      { timeoutMs: 20000 }
    );
    let best = null;
    for (const row of out.split(/\r?\n/)) {
      const k = parseFloat(row.split(',').find((x) => x && x !== 'N/A'));
      if (isFinite(k) && k <= t + 0.01 && (best == null || k > best)) best = k;
    }
    return best == null ? from : best;
  } catch (e) {
    log.warn('keyframe lookup failed: ' + e.message);
    return t;
  }
}

let nvencOk = null;
async function hasNvenc() {
  if (nvencOk != null) return nvencOk;
  // Being listed in `-encoders` is not enough: an old driver rejects the encoder's NVENC API version.
  try {
    await run(ffmpeg(), ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=10:d=0.5', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { timeoutMs: 20000 });
    nvencOk = true;
  } catch (e) {
    nvencOk = false;
    log.warn('NVENC unavailable, video transcoding uses libx264: ' + e.message.split('\n')[0]);
  }
  return nvencOk;
}

// Streams fragmented MP4 starting at `start` (a keyframe) with audio track `audioIdx` to `res`.
async function stream(file, info, { start = 0, audioIdx = 0 }, req, res) {
  const a = info.audio[audioIdx] || info.audio[0];
  const args = ['-nostdin', '-hide_banner', '-v', 'error'];
  if (start > 0) args.push('-ss', start.toFixed(3));
  args.push('-i', file, '-map', '0:v:0?');
  if (a) args.push('-map', `0:a:${a.index}`);
  args.push('-sn', '-dn');
  if (info.playback.videoCopy) {
    args.push('-c:v', 'copy');
    if (info.video && info.video.codec === 'hevc') args.push('-tag:v', 'hvc1');
  } else if (await hasNvenc()) {
    args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', String(Math.max(1, Math.floor(os.cpus().length / 2))));
  }
  if (a) {
    if (AUDIO_COPY_TO_MP4.has(a.codec)) args.push('-c:a', 'copy');
    else args.push('-c:a', 'aac', '-b:a', a.channels > 2 ? '256k' : '192k', '-ac', String(Math.min(2, a.channels || 2)));
  }
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  log.info(`stream ${path.basename(file)} from ${start.toFixed(2)}s audio#${a ? a.index : '-'} (${a ? a.codec : '-'}) video ${info.playback.videoCopy ? 'copy' : 'transcode'}`);
  const p = spawn(ffmpeg(), args, { windowsHide: true });
  try {
    os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {}
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Stream-Start': String(start) });
  p.stdout.pipe(res);
  let err = '';
  p.stderr.on('data', (d) => (err = (err + d).slice(-1000)));
  const stop = () => {
    if (p.exitCode == null) p.kill('SIGKILL');
  };
  req.on('close', stop);
  res.on('close', stop);
  p.on('close', (code) => {
    if (code && code !== 255 && err) log.warn(`ffmpeg stream exit ${code}: ${err.trim()}`);
    res.end();
  });
}

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo' };

// Serves the original file with HTTP Range support (direct playback & seeking).
function serveFile(file, req, res) {
  const stat = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    return fs.createReadStream(file).pipe(res);
  }
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
  if (m && !m[1] && m[2]) {
    start = stat.size - parseInt(m[2], 10);
    end = stat.size - 1;
  }
  if (start >= stat.size || end < start) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
    return res.end();
  }
  end = Math.min(end, stat.size - 1);
  res.writeHead(206, {
    'Content-Type': type,
    'Content-Length': end - start + 1,
    'Content-Range': `bytes ${start}-${end}/${stat.size}`,
    'Accept-Ranges': 'bytes',
  });
  fs.createReadStream(file, { start, end }).pipe(res);
}

// Decodes `dur` seconds of audio track `audioIdx` from `start` to 16 kHz mono WAV (for Whisper).
function extractAudioWav(file, start, dur, audioIdx = 0) {
  return new Promise((resolve, reject) => {
    const args = ['-nostdin', '-hide_banner', '-v', 'error', '-ss', start.toFixed(3), '-t', dur.toFixed(3), '-i', file, '-map', `0:a:${audioIdx}`, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', '-threads', '2', 'pipe:1'];
    const p = spawn(ffmpeg(), args, { windowsHide: true });
    try {
      os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {}
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('ffmpeg не найден') : e));
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg audio: ${err.trim().slice(-300)}`))));
  });
}

async function toolsAvailable() {
  try {
    const v = await run(ffmpeg(), ['-hide_banner', '-version'], { timeoutMs: 10000 });
    await run(ffprobe(), ['-hide_banner', '-version'], { timeoutMs: 10000 });
    return { ok: true, version: v.split('\n')[0].trim(), ffmpeg: ffmpeg() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = { probe, keyframeBefore, stream, serveFile, extractAudioWav, ffmpeg, ffprobe, run, toolsAvailable, lang2 };
