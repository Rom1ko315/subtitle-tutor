'use strict';
// Subtitles for local files: sidecar .srt/.ass/.ssa/.vtt next to the video, embedded MKV text tracks
// (extracted with ffmpeg), manual uploads. Everything becomes cues [{start, end, text}] (+ VTT text).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const media = require('./media');

const SUB_EXT = ['.srt', '.vtt', '.ass', '.ssa'];

// ---- text decoding: BOM, UTF-8, UTF-16, otherwise Windows-1251 (typical for Russian .srt) ----
function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.slice(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.slice(2));
  // UTF-16 without BOM: lots of zero bytes
  const zeros = buf.slice(0, 2000).filter((b) => b === 0).length;
  if (zeros > 200) return new TextDecoder(buf[0] === 0 ? 'utf-16be' : 'utf-16le').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1251').decode(buf);
  }
}

function ts(s) {
  // 00:01:02,345 | 00:01:02.345 | 1:02.34 (ASS: h:mm:ss.cc)
  const m = String(s).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (!m) return NaN;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) / 1000 : 0;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
}

function cleanText(t) {
  return t
    .replace(/<[^>]+>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N|\\n/g, ' ')
    .replace(/\\h/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSrtVtt(text) {
  const cues = [];
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/);
  for (const b of blocks) {
    const lines = b.split('\n').filter((l) => l.trim() !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(z.trim().split(/\s+/)[0]);
    const body = cleanText(lines.slice(i + 1).join(' '));
    if (isFinite(start) && isFinite(end) && body) cues.push({ start, end, text: body });
  }
  return cues;
}

function parseAss(text) {
  const cues = [];
  let format = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (/^\[Events\]/i.test(line)) format = [];
    else if (format && /^Format:/i.test(line)) format = line.slice(7).split(',').map((s) => s.trim().toLowerCase());
    else if (format && format.length && /^Dialogue:/i.test(line)) {
      const parts = line.slice(9).split(',');
      const fields = {};
      format.forEach((f, idx) => {
        fields[f] = idx === format.length - 1 ? parts.slice(idx).join(',') : parts[idx];
      });
      const start = ts(fields.start);
      const end = ts(fields.end);
      // Skip typesetting/sign layers that are drawings (\p1).
      if (/\\p[1-9]/.test(fields.text || '')) continue;
      const body = cleanText(fields.text || '');
      if (isFinite(start) && isFinite(end) && body) cues.push({ start, end, text: body });
    }
  }
  return cues;
}

function parse(text, name = '') {
  const ext = path.extname(name).toLowerCase();
  let cues = ext === '.ass' || ext === '.ssa' || /^\s*\[Script Info\]/i.test(text) ? parseAss(text) : parseSrtVtt(text);
  cues.sort((a, b) => a.start - b.start);
  // Merge exact duplicates (ASS often has the same line on several layers).
  cues = cues.filter((c, i) => !(i && cues[i - 1].start === c.start && cues[i - 1].text === c.text));
  return cues;
}

function detectLang(cues) {
  const s = cues.slice(0, 200).map((c) => c.text).join(' ');
  const cyr = (s.match(/[Ѐ-ӿ]/g) || []).length;
  const lat = (s.match(/[A-Za-z]/g) || []).length;
  if (!cyr && !lat) return '';
  return cyr >= lat ? 'ru' : 'en';
}

function toVtt(cues) {
  const f = (t) => {
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = (t % 60).toFixed(3).padStart(6, '0');
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`;
  };
  return 'WEBVTT\n\n' + cues.map((c) => `${f(c.start)} --> ${f(c.end)}\n${c.text}`).join('\n\n') + '\n';
}

// Sidecar files: "Movie.srt", "Movie.en.srt", "Movie.rus.ass", "Movie_ru.vtt" next to "Movie.mkv".
function findSidecars(videoFile) {
  const dir = path.dirname(videoFile);
  const base = path.basename(videoFile, path.extname(videoFile)).toLowerCase();
  let entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of entries) {
    const ext = path.extname(name).toLowerCase();
    if (!SUB_EXT.includes(ext)) continue;
    const stem = path.basename(name, path.extname(name)).toLowerCase();
    if (stem !== base && !stem.startsWith(base + '.') && !stem.startsWith(base + '_') && !stem.startsWith(base + ' ')) continue;
    const tag = stem.slice(base.length).replace(/^[._ ]/, '');
    out.push({ file: path.join(dir, name), name, lang: media.lang2(tag.split(/[._ ]/)[0]) || '', tag });
  }
  return out;
}

function loadFile(file) {
  const text = decodeText(fs.readFileSync(file));
  const cues = parse(text, file);
  return { cues, lang: detectLang(cues) };
}

// Extract embedded text subtitle track #idx (0-based among subtitle streams) as SRT and parse it.
function extractEmbedded(videoFile, idx) {
  return new Promise((resolve, reject) => {
    const args = ['-nostdin', '-hide_banner', '-v', 'error', '-i', videoFile, '-map', `0:s:${idx}`, '-f', 'srt', 'pipe:1'];
    const p = spawn(media.ffmpeg(), args, { windowsHide: true });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg subtitles: ${err.trim().slice(-300)}`));
      const cues = parse(Buffer.concat(chunks).toString('utf8'), 'x.srt');
      resolve({ cues, lang: detectLang(cues) });
    });
  });
}

module.exports = { decodeText, parse, parseSrtVtt, parseAss, toVtt, findSidecars, loadFile, extractEmbedded, detectLang };
