'use strict';
// Configuration: config.json (defaults, edited by hand) + settings.json (changed from the side panel)
// + tuned.json (written by autotune.py).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { settingsFile, tunedFile } = require('./paths');

const DIR = __dirname;
const CONFIG_FILE = path.join(DIR, 'config.json');
const OVERRIDES_FILE = settingsFile();
const TUNED_FILE = tunedFile();

const TASKS = ['translate', 'cleanup', 'segment', 'proactive', 'summarize', 'dictionary', 'chat'];
const PROFILES = ['balance', 'quality', 'economy'];
// Keys the side panel may change at runtime.
const PANEL_KEYS = ['profile', 'routing', 'allLocal', 'tts', 'lmstudio', 'claude'];

const events = new EventEmitter();

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return fallback;
  }
}

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch === undefined ? base : patch;
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge(out[k], v);
  return out;
}

let config = readJson(CONFIG_FILE, null);
if (!config) throw new Error(`Не удалось прочитать ${CONFIG_FILE}`);
let overrides = readJson(OVERRIDES_FILE, {});
let current = deepMerge(config, overrides);

function get() {
  return current;
}

function update(patch) {
  const clean = {};
  for (const k of PANEL_KEYS) {
    if (current.claudeEnabled !== true && ['routing', 'allLocal', 'claude'].includes(k)) continue;
    if (patch[k] !== undefined) clean[k] = patch[k];
  }
  if (clean.profile && !PROFILES.includes(clean.profile)) delete clean.profile;
  if (clean.routing) {
    for (const k of Object.keys(clean.routing)) {
      if (!TASKS.includes(k) || !['local', 'claude'].includes(clean.routing[k])) delete clean.routing[k];
    }
  }
  const prev = current;
  const next = deepMerge(overrides, clean);
  fs.mkdirSync(path.dirname(OVERRIDES_FILE), { recursive: true });
  fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(next, null, 2));
  overrides = next;
  current = deepMerge(config, overrides);
  events.emit('change', current, prev);
  return current;
}

function readTuned() {
  return readJson(TUNED_FILE, null);
}

function pythonPath() {
  const c = current.python;
  if (c) return c;
  const venv = path.join(DIR, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venv)) return venv;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function lmsPath() {
  if (current.lmstudio.lmsPath) return current.lmstudio.lmsPath;
  const p = path.join(os.homedir(), '.lmstudio', 'bin', process.platform === 'win32' ? 'lms.exe' : 'lms');
  return fs.existsSync(p) ? p : 'lms';
}

module.exports = {
  get, update, readTuned, pythonPath, lmsPath, events, TASKS, PROFILES,
  DIR, TUNED_FILE, CONFIG_FILE,
};
