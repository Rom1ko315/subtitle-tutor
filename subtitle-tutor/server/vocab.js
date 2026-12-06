'use strict';
// Learning vocabulary: every dictionary lookup is saved with the video/file it came from
// (videoId is "yt:<id>", "<host>:<hash>" or "file:<fingerprint>"), so "what did I remember" quizzes
// cover YouTube, sites and local files alike.
const fs = require('fs');
const path = require('path');

const FILE = path.join(require('./paths').dataDir(), 'vocab.json');
let items = [];
try {
  items = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}

function save() {
  fs.writeFile(FILE, JSON.stringify(items, null, 1), () => {});
}

function add(entry, { videoId, title, context }) {
  const word = String(entry.word || '').trim();
  if (!word) return null;
  const key = word.toLowerCase();
  let it = items.find((x) => x.word.toLowerCase() === key && x.videoId === videoId);
  if (it) {
    it.count++;
    it.lastAt = new Date().toISOString();
  } else {
    it = {
      word, ipa: entry.ipa || '', pos: entry.pos || '', meaning: entry.meaning || '', example: entry.example || '',
      context: String(context || '').slice(0, 300), videoId: videoId || '', title: String(title || '').slice(0, 200),
      count: 1, addedAt: new Date().toISOString(), lastAt: new Date().toISOString(),
    };
    items.push(it);
    if (items.length > 5000) items.splice(0, items.length - 5000);
  }
  save();
  return it;
}

function list({ limit = 50, videoId } = {}) {
  const src = videoId ? items.filter((x) => x.videoId === videoId) : items;
  return src.slice().sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, limit);
}

module.exports = { add, list };
