'use strict';
// Claude Code CLI wrapper with one persistent session per video:
// first call -> `claude -p --output-format json ...`, store session_id; next calls -> `--resume <session_id>`.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const { replySchema } = require('./prompts');
const log = require('./log').logger('claude');

const DATA_DIR = require('./paths').dataDir();
// Neutral working dir: no CLAUDE.md is picked up, and --resume finds sessions (they are stored per cwd).
const CWD = path.join(DATA_DIR, 'claude-cwd');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
fs.mkdirSync(CWD, { recursive: true });

let sessions = {};
try {
  sessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
} catch {}
function saveSessions() {
  fs.writeFile(SESSIONS_FILE, JSON.stringify(sessions, null, 2), () => {});
}

const state = { available: null, version: null, lastError: null, checkedAt: 0, cooldownUntil: 0 };

function usable() {
  return state.available !== false && Date.now() >= state.cooldownUntil;
}

class ClaudeError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function command() {
  return settings.get().claude.command || 'claude';
}

function check() {
  try {
    const r = spawnSync(command(), ['--version'], { encoding: 'utf8', timeout: 15000, windowsHide: true, shell: false });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(r.stderr || `exit ${r.status}`);
    state.available = true;
    state.version = r.stdout.trim();
    state.lastError = null;
  } catch (e) {
    state.available = false;
    state.lastError =
      e.code === 'ENOENT'
        ? 'Claude Code CLI не найден в PATH. Установите: npm i -g @anthropic-ai/claude-code (или https://claude.ai/code), затем выполните `claude` один раз для входа.'
        : `Claude CLI не запускается: ${e.message}`;
    log.error(state.lastError);
  }
  state.checkedAt = Date.now();
  return state;
}

function run(args, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(command(), args, { cwd: CWD, windowsHide: true, shell: false });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      p.kill();
      reject(new ClaudeError(`Claude не ответил за ${Math.round(timeoutMs / 1000)} с`, 'timeout'));
    }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT') {
        state.available = false;
        state.lastError = 'Claude Code CLI не найден в PATH';
      }
      reject(new ClaudeError(state.lastError || e.message, e.code === 'ENOENT' ? 'not_found' : 'spawn'));
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      let j = null;
      try {
        j = JSON.parse(out);
      } catch {}
      if (!j) return reject(new ClaudeError(`Claude CLI вернул не-JSON (код ${code}): ${(err || out).slice(0, 400)}`, 'bad_output'));
      if (j.is_error) {
        const msg = String(j.result || j.api_error_status || j.subtype || 'error');
        const limit = /limit|quota|429|overloaded|credit/i.test(msg);
        // Usage limits: give Claude a 5-minute break, Gemma leads the conversation meanwhile.
        if (limit) state.cooldownUntil = Date.now() + 5 * 60 * 1000;
        return reject(new ClaudeError(`Claude: ${msg.slice(0, 300)}`, limit ? 'limit' : 'api'));
      }
      state.available = true;
      state.lastError = null;
      resolve(j);
    });
    p.stdin.end(input);
  });
}

function baseArgs(systemPrompt, { schema = true } = {}) {
  const c = settings.get().claude;
  const args = [
    '-p', '--output-format', 'json',
    '--system-prompt', systemPrompt,
    '--tools', '',            // pure conversation, no file/shell tools
    '--strict-mcp-config',    // ignore user MCP servers
    '--setting-sources', '',  // ignore hooks/plugins from user settings
  ];
  if (schema) args.push('--json-schema', JSON.stringify(replySchema(settings.get().features)));
  if (c.model) args.push('--model', c.model);
  if (c.effort) args.push('--effort', c.effort);
  return args;
}

// Sends a message within the video's session. Returns {reply, raw, sessionId, ms}.
async function ask(videoId, systemPrompt, message) {
  const c = settings.get().claude;
  const args = baseArgs(systemPrompt);
  const known = sessions[videoId];
  if (known && known.sessionId) args.push('--resume', known.sessionId);
  const t0 = Date.now();
  let j;
  try {
    j = await run(args, message, c.timeoutMs || 90000);
  } catch (e) {
    // A stale/deleted session: start a new one once.
    if (known && /session|resume|not found/i.test(e.message) && e.code !== 'timeout') {
      log.warn(`resume ${known.sessionId} failed, starting new session: ${e.message}`);
      delete sessions[videoId];
      return ask(videoId, systemPrompt, message);
    }
    state.lastError = e.message;
    throw e;
  }
  if (j.session_id) {
    sessions[videoId] = { sessionId: j.session_id, updatedAt: new Date().toISOString(), turns: ((known && known.turns) || 0) + 1 };
    saveSessions();
  }
  const reply = j.structured_output || parseReply(j.result);
  return { reply, sessionId: j.session_id, ms: Date.now() - t0, cost: j.total_cost_usd };
}

// One-off call without session (used when a router task falls back to Claude).
async function oneShot(systemPrompt, message, { json = false } = {}) {
  const c = settings.get().claude;
  const args = baseArgs(systemPrompt, { schema: false });
  args.push('--no-session-persistence');
  const j = await run(args, message, c.timeoutMs || 90000);
  return json ? parseJsonLoose(j.result) : String(j.result || '').trim();
}

function parseJsonLoose(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(s);
  } catch {}
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  const a2 = s.indexOf('[');
  const b2 = s.lastIndexOf(']');
  for (const [x, y] of [[a, b], [a2, b2]]) {
    if (x >= 0 && y > x) {
      try {
        return JSON.parse(s.slice(x, y + 1));
      } catch {}
    }
  }
  return null;
}

function parseReply(text) {
  const j = parseJsonLoose(text);
  if (j && typeof j === 'object' && !Array.isArray(j) && (j.say || j.show)) return j;
  const s = String(text || '');
  // A reply cut off by the token limit is broken JSON: salvage the readable text instead of showing JSON.
  if (/^\s*(```(?:json)?\s*)?\{/.test(s)) {
    const str = (m) => {
      try {
        return JSON.parse('"' + m + '"');
      } catch {
        return m.replace(/\\n/g, '\n').replace(/\\"/g, '"');
      }
    };
    const show = /"show"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(s);
    const parts = [...s.matchAll(/"text"\s*:\s*"((?:[^"\\]|\\.)*)"?/g)].map((m) => str(m[1]).trim()).filter(Boolean);
    const out = show ? str(show[1]) : parts.join(' ');
    if (out) return { say: out, show: out, actions: [] };
  }
  return { say: s, show: s, actions: [] };
}

function reset(videoId) {
  const had = !!sessions[videoId];
  delete sessions[videoId];
  saveSessions();
  return had;
}

function hasSession(videoId) {
  return !!(sessions[videoId] && sessions[videoId].sessionId);
}

module.exports = { ask, oneShot, reset, check, state, usable, hasSession, parseJsonLoose, parseReply, ClaudeError };
