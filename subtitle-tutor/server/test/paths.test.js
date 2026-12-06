'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const serverDir = path.resolve(__dirname, '..');

function evaluate(code, env) {
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: serverDir, env, encoding: 'utf8' }));
}

test('default paths preserve the server profile locations', () => {
  const env = { ...process.env };
  delete env.ST_DATA_DIR;
  delete env.ST_LOG_DIR;
  const paths = evaluate(`
    const paths = require('./paths');
    console.log(JSON.stringify(Object.fromEntries(Object.entries(paths).map(([key, get]) => [key, get()]))));
  `, env);
  assert.deepEqual(paths, {
    dataDir: path.join(serverDir, 'data'),
    settingsFile: path.join(serverDir, 'settings.json'),
    logsDir: path.join(serverDir, 'logs'),
    tunedFile: path.join(serverDir, 'tuned.json'),
    tmpDir: path.join(serverDir, 'tmp'),
  });
});

test('settings overrides are read and written in a fresh test profile', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-paths-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const data = path.join(tmp, 'data');
  const logs = path.join(tmp, 'logs');
  const env = { ...process.env, ST_DATA_DIR: data, ST_LOG_DIR: logs, ST_LEARNING_DB: path.join(data, 'learning.db') };
  const isolated = evaluate(`
    const paths = require('./paths');
    const settings = require('./settings');
    settings.update({ profile: 'economy' });
    console.log(JSON.stringify([paths.dataDir(), paths.settingsFile(), paths.logsDir(), paths.tunedFile(), paths.tmpDir()]));
  `, env);
  const file = path.join(data, 'settings.json');
  assert.deepEqual(isolated, [data, file, logs, path.join(data, 'tuned.json'), path.join(data, 'tmp')]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { profile: 'economy' });
  assert.equal(evaluate("console.log(JSON.stringify(require('./settings').get().profile))", env), 'economy');
});
