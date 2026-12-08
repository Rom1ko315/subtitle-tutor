'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../../..');
const wrapper = '.superpowers/sdd/bin/agy-task.sh';
const settings = 'docs/experiment/tools/agy-settings.json';
const plan = 'docs/plans/dry-run.md';

function dryRun(t, behavior) {
  const cwd = fs.mkdtempSync(path.join(root, '.superpowers/sdd/.agy-task-test-'));
  const pidFile = path.join(cwd, 'pids.json');
  t.after(async () => {
    // Let the fakes release their handles even if the test host denies taskkill.
    if (fs.existsSync(pidFile)) fs.writeFileSync(path.join(cwd, 'stop'), '');
    await fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 10 });
  });
  const write = (name, content) => {
    const file = path.join(cwd, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode: 0o755 });
  };
  write(wrapper, fs.readFileSync(path.join(root, wrapper)));
  write(settings, fs.readFileSync(path.join(root, settings)));
  write(plan, '# Plan\r\n### Task 2: Wrapper\r\n#### Interfaces\r\nVerbatim brief.\r\n### Task 3: Other\r\n');
  write('context.md', 'Context provided by the controller.');
  write('fake-bin/agy', '#!/usr/bin/env bash\nnode fake-bin/agy.js "$@"\n');
  write('fake-bin/agy.js', `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
function waitForCleanup() {
  setInterval(() => {
    if (!fs.existsSync('pids.json') || fs.existsSync('stop')) process.exit();
  }, 100);
}
if (args[0] === '--child') {
  waitForCleanup();
  return;
}
const log = args[args.indexOf('--log-file') + 1];
const prefix = log.replace(/-agy[.]log$/, '');
fs.writeFileSync(log, JSON.stringify({ args, cwd: process.cwd() }));
if (process.env.FAKE_AGY === 'hang') {
  const child = spawn(process.execPath, [__filename, '--child'], { stdio: 'ignore' });
  fs.writeFileSync('pids.json', JSON.stringify([process.pid, child.pid]));
  waitForCleanup();
} else if (process.env.FAKE_AGY === 'report') {
  fs.writeFileSync(prefix + '-report.md', 'Full report\\n');
  fs.writeFileSync(prefix + '-final.txt', 'Status DONE\\n');
} else {
  process.stderr.write('Fake agy finished without artifacts\\n');
}
`);

  const workspace = '.superpowers/sdd/dry-run';
  const artifact = name => path.join(cwd, workspace, `task-2-${name}`);
  if (behavior === 'missing') {
    write(path.relative(cwd, artifact('report.md')), 'Stale report');
    write(path.relative(cwd, artifact('final.txt')), 'Stale final');
  }
  const result = spawnSync('bash', ['-c', 'export PATH="$PWD/fake-bin:$PATH"; exec bash "$@"',
    'test', wrapper, '2', 'fake-model', 'high', 'context.md'], {
    cwd,
    env: { ...process.env, PLAN: plan, FAKE_AGY: behavior, AGY_PRINT_TIMEOUT: '',
      AGY_HARD_TIMEOUT_SECONDS: behavior === 'hang' ? '2' : '10' },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.ifError(result.error);
  return { cwd, result, artifact, read: name => fs.readFileSync(artifact(name), 'utf8') };
}

test('agy-task accepts an empty capture when both deliverables exist', t => {
  const { cwd, result, artifact, read } = dryRun(t, 'report');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /EXIT=0\r?\nStatus DONE/);
  assert.equal(read('agy.stdout.txt'), '');
  assert.equal(read('report.md'), 'Full report\n');
  assert.equal(read('final.txt'), 'Status DONE\n');
  assert.equal(read('brief.md'), '### Task 2: Wrapper\n#### Interfaces\nVerbatim brief.\n');
  assert.match(read('base.txt'), /^[a-f0-9]+\r?\n$/);
  const launch = JSON.parse(read('agy.log'));
  assert.deepEqual(launch.args, [
    '-p', read('prompt.md'), '--sandbox', '--settings', settings, '--mode', 'accept-edits',
    '--model', 'fake-model', '--effort', 'high', '--log-file', artifact('agy.log'),
    '--output-format', 'json', '--print-timeout', '60m',
  ]);
  assert.equal(launch.cwd, cwd);
  assert.match(launch.args[1], /Context provided by the controller/);
  for (const file of ['report.md', 'final.txt']) assert.ok(launch.args[1].includes(artifact(file)));
});

test('agy-task times out and terminates agy and its child', async t => {
  const { cwd, result } = dryRun(t, 'hang');
  assert.equal(result.status, 124, result.stderr);
  assert.match(result.stdout, /EXIT=timeout/);
  assert.doesNotMatch(result.stderr, /could not confirm termination/);
  for (const pid of JSON.parse(fs.readFileSync(path.join(cwd, 'pids.json')))) {
    await t.waitFor(() => {
      // POSIX may retain a killed grandchild as a zombie until it is reaped.
      if (process.platform !== 'win32') {
        const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
        if (state.stdout?.trim().startsWith('Z')) return;
      }
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }, { timeout: 2000 });
  }
});

test('agy-task reports missing deliverables even when agy exits zero', t => {
  const { result, artifact, read } = dryRun(t, 'missing');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /EXIT=missing-report/);
  assert.match(result.stderr, /did not write a non-empty .*task-2-report[.]md/);
  assert.match(result.stderr, /did not write a non-empty .*task-2-final[.]txt/);
  assert.equal(fs.existsSync(artifact('report.md')), false);
  assert.equal(fs.existsSync(artifact('final.txt')), false);
  assert.match(read('agy.stdout.txt'), /Fake agy finished without artifacts/);
});
