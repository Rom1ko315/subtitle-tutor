'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { setTimeout: delay } = require('timers/promises');
const { promisify } = require('util');

const run = promisify(execFile);
const serverDir = path.resolve(__dirname, '../..');

async function startServer({ env = {} } = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-smoke-'));
  const dataDir = path.join(tmp, 'data');
  const windows = process.platform === 'win32';
  const child = spawn(process.execPath, ['server.js'], {
    cwd: serverDir,
    env: {
      ...process.env,
      ST_SKIP_AUTOTUNE: '1',
      ST_MIN_FREE_RAM_GB: '0',
      ST_MIN_FREE_VRAM_GB: '0',
      PYTHONDONTWRITEBYTECODE: '1',
      HF_HUB_OFFLINE: '1',
      ...env,
      ST_DATA_DIR: dataDir,
      ST_LEARNING_DB: path.join(dataDir, 'learning.db'),
      ST_LOG_DIR: path.join(tmp, 'logs'),
      ST_PORT: '0',
    },
    stdio: windows ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
    detached: !windows,
    windowsHide: true,
  });
  let spawnError;
  let exited = false;
  const exit = new Promise((resolve) => {
    child.once('exit', () => {
      exited = true;
      resolve();
    });
    child.once('error', (error) => {
      spawnError = error;
      if (!child.pid) resolve();
    });
  });
  let stdout = '';
  let stderr = '';
  let url;
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout = (stdout + chunk).slice(-8192);
    // ST_PORT=0 lets the kernel allocate the port on the actual HTTP listener.
    url ||= stdout.match(/\[server\] listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-8192); });

  let stopping;
  function stop() {
    stopping ||= (async () => {
      let cleanupError;
      if (child.pid && windows && !exited) {
        try {
          await run('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
        } catch (error) {
          // Restricted Windows sessions may deny taskkill's process enumeration.
          if (child.connected) child.disconnect();
          const stopped = await Promise.race([exit.then(() => true), delay(5000, false, { ref: false })]);
          if (!stopped) {
            child.kill();
            cleanupError = error;
          }
        }
      } else if (child.pid && !windows) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
      await exit;
      child.stdout.destroy();
      child.stderr.destroy();
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (cleanupError) throw cleanupError;
    })();
    return stopping;
  }

  try {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (exited) throw new Error(`Server exited before /health (exit code ${child.exitCode})`);
      if (url) {
        const response = await fetch(url + '/health', {
          signal: AbortSignal.timeout(Math.max(1, Math.min(1000, deadline - Date.now()))),
        }).catch(() => null);
        if (response) {
          await response.body?.cancel();
          if (response.status === 200) return { url, stop, dataDir };
        }
      }
      await delay(Math.max(0, Math.min(100, deadline - Date.now())));
    }
    throw new Error('Timed out after 60 s waiting for /health');
  } catch (error) {
    const diagnostics = new Error(`${error.message}\n${stdout}\n${stderr}`, { cause: error });
    try {
      await stop();
    } catch (cleanupError) {
      throw new AggregateError([diagnostics, cleanupError], 'Server startup and cleanup failed');
    }
    throw diagnostics;
  }
}

module.exports = { startServer };
