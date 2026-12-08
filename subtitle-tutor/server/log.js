'use strict';
// Simple file + console logger. Files: server/logs/server-YYYY-MM-DD.log
const fs = require('fs');
const path = require('path');

const LOG_DIR = require('./paths').logsDir();
fs.mkdirSync(LOG_DIR, { recursive: true });

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return {
    day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`,
  };
}

function write(level, scope, args) {
  const { day, time } = stamp();
  const msg = args
    .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a)))
    .join(' ');
  const line = `${time} ${level.padEnd(5)} [${scope}] ${msg}`;
  if (level === 'ERROR') console.error(line);
  else if (level !== 'DEBUG' || process.env.ST_DEBUG) console.log(line);
  try {
    fs.appendFileSync(path.join(LOG_DIR, `server-${day}.log`), line + '\n');
  } catch {
    // Keep console logging available if the log file cannot be written.
  }
}

function logger(scope) {
  return {
    debug: (...a) => write('DEBUG', scope, a),
    info: (...a) => write('INFO', scope, a),
    warn: (...a) => write('WARN', scope, a),
    error: (...a) => write('ERROR', scope, a),
  };
}

module.exports = { logger, LOG_DIR };
