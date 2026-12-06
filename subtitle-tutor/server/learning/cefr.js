'use strict';
// CEFR scale and word difficulty.
// Levels are numbers: A1=1, A2=2, B1=3, B2=4, C1=5, C2=6; "+" is half a step (B1+ = 3.5).
// Word difficulty comes from frequency (wordfreq Zipf values, models/wordfreq-<lang>.json):
// frequent words are learnt first, so a word's frequency band approximates its CEFR level.
const fs = require('fs');
const path = require('path');

const NAMES = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const SKILLS = ['listening', 'vocabulary', 'grammar', 'speaking'];

function label(x) {
  if (x == null || !isFinite(x)) return '—';
  const v = Math.max(1, Math.min(6, x));
  const base = Math.floor(v + 1e-9);
  const plus = v - base >= 0.5 && base < 6;
  return NAMES[base - 1] + (plus ? '+' : '');
}

function parse(s) {
  if (typeof s === 'number') return s;
  const m = /^\s*([ABC])\s*([12])\s*(\+|-)?/i.exec(String(s || ''));
  if (!m) return null;
  const v = { A: 0, B: 2, C: 4 }[m[1].toUpperCase()] + Number(m[2]);
  return m[3] === '+' ? v + 0.5 : m[3] === '-' ? v - 0.25 : v;
}

// Rounds to the scale used for display and storage (0.5 steps).
function snap(x) {
  return Math.max(1, Math.min(6, Math.round(x * 2) / 2));
}

// Coarse band for adaptation rules.
function band(x) {
  if (x == null) return 'B';
  return x < 2.75 ? 'A' : x < 4.75 ? 'B' : 'C';
}

// ---------------- word difficulty ----------------
const freq = {};
function freqTable(lang) {
  if (!freq[lang]) {
    try {
      freq[lang] = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'models', `wordfreq-${lang}.json`), 'utf8'))));
    } catch {
      freq[lang] = new Map();
    }
  }
  return freq[lang];
}

// Zipf frequency -> approximate CEFR level of the word.
function zipfToLevel(z) {
  if (z >= 5.6) return 1;
  if (z >= 5.0) return 2;
  if (z >= 4.4) return 3;
  if (z >= 3.8) return 4;
  if (z >= 3.2) return 5;
  return 6;
}

function normWord(w) {
  return String(w || '').toLowerCase().replace(/ё/g, 'е').replace(/[’`]/g, "'").replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');
}

// Returns the CEFR level of a word, or null for unknown tokens (names, typos).
function wordLevel(word, lang) {
  const w = normWord(word);
  if (!w || w.length < 2) return null;
  const t = freqTable(lang);
  let z = t.get(w);
  if (z == null && lang === 'ru') z = t.get(w.replace(/е/g, 'ё'));
  if (z == null && lang === 'en' && w.endsWith("'s")) z = t.get(w.slice(0, -2));
  if (z == null) return t.size ? 6.5 : null; // rarer than the 40k most frequent words
  return zipfToLevel(z);
}

function tokenize(text) {
  return String(text || '').match(/[\p{L}][\p{L}'’-]*/gu) || [];
}

// Text difficulty: share of words above the reader's level, speech rate.
function textProfile(lines, lang) {
  let words = 0;
  const levels = [];
  let speech = 0;
  for (const l of lines) {
    const toks = tokenize(l.text);
    words += toks.length;
    for (const t of toks) {
      const lv = wordLevel(t, lang);
      if (lv != null) levels.push(lv);
    }
    if (l.end > l.start) speech += Math.min(15, l.end - l.start);
  }
  levels.sort((a, b) => a - b);
  // the level that covers 95% of running words: a text is comfortable when that is within reach
  const p95 = levels.length ? levels[Math.min(levels.length - 1, Math.floor(levels.length * 0.95))] : null;
  const wpm = speech > 20 ? Math.round((words / speech) * 60) : null;
  return { words, p95, wpm, levels };
}

module.exports = { NAMES, SKILLS, label, parse, snap, band, wordLevel, tokenize, textProfile, normWord, freqTable };
