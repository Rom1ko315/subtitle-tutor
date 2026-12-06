'use strict';

const path = require('path');

function dataDir() {
  return process.env.ST_DATA_DIR ? path.resolve(process.env.ST_DATA_DIR) : path.join(__dirname, 'data');
}

function settingsFile() {
  return path.join(process.env.ST_DATA_DIR ? dataDir() : __dirname, 'settings.json');
}

function logsDir() {
  return process.env.ST_LOG_DIR ? path.resolve(process.env.ST_LOG_DIR) : path.join(__dirname, 'logs');
}

function tunedFile() {
  return path.join(process.env.ST_DATA_DIR ? dataDir() : __dirname, 'tuned.json');
}

function tmpDir() {
  return path.join(process.env.ST_DATA_DIR ? dataDir() : __dirname, 'tmp');
}

module.exports = { dataDir, settingsFile, logsDir, tunedFile, tmpDir };
