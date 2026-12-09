'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { hookScript } = require('./publish-run.js');

const tool = path.join(__dirname, 'publish-run.js');
const fixtures = path.join(__dirname, 'fixtures');
const repo = ['C:', 'Work', 'SampleRepo'].join('/');
const since = '2026-12-08T10:00:00.000Z';
const until = '2026-12-08T10:01:00.000Z';

function fixtureRun(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, '.publish-run-test-'));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  fs.cpSync(fixtures, dir, { recursive: true });
  const plan = path.join(dir, 'sdd');
  const out = path.join(dir, 'out');
  const subagents = path.join(dir, 'subagents');
  const session = path.join(dir, 'session.jsonl');
  const denylist = path.join(dir, 'excluded-terms.txt');
  const log = path.join(plan, 'task-1-codex.log');
  // Restore planted matches only in the temporary copies, so scanning the source includes the fixtures.
  const marks = {
    'drive-slash': ':/', 'drive-backslash': ':\\', 'escaped-drive': ':\\\\',
    'git-drive': '/' + 'c/', tilde: '~' + '/', profile: '%' + 'USERPROFILE%', home: '$' + 'HOME',
    at: '@', 'key-prefix': 'sk' + '-',
  };
  for (const file of [log, path.join(plan, 'task-1-report.md')]) {
    const source = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, source.replace(/⟦([\w-]+)⟧/g, (_mark, name) => marks[name]));
  }
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace(/\r?\n/g, '\r\n'));
  fs.writeFileSync(path.join(plan, 'not-public.pdf'), '%PDF-1.0');
  fs.writeFileSync(path.join(plan, 'not-public.pdf.bak'), '%PDF-1.0');
  fs.writeFileSync(path.join(plan, 'not-public.txt'), Buffer.from([0x00, 0xff, 0xfe, 0x03]));
  const first = new Date(since);
  const last = new Date(first.valueOf() + 3000);
  for (const [file, time] of [
    ['task-1-round1.log', first],
    ['task-1-round1-final.txt', last],
    ['task-1-round1-report.md.bak', first],
  ]) {
    fs.utimesSync(path.join(plan, file), time, time);
  }
  const run = (...args) => {
    const result = spawnSync(process.execPath, [tool, ...args, '--denylist', denylist, '--repo', repo], {
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    return result;
  };
  const read = file => fs.readFileSync(path.join(out, file), 'utf8');
  const collect = (...args) => run('collect', '--plan', plan, '--out', out, ...args);
  return { dir, plan, out, subagents, session, denylist, log, run, read, collect };
}

test('collect sanitizes the allowed Codex text and calculates stats for both rounds', t => {
  const { collect, run, read, out, log } = fixtureRun(t);
  assert.match(fs.readFileSync(log, 'utf8'), /\r\n/);
  assert.equal(collect().status, 0);
  const report = read('codex/task-1-report.md');
  assert.match(report, /Private mail \[e-mail скрыт\]/);
  assert.match(report, /12345\+tester@users\.noreply\.github\.com/);
  assert.match(report, /Key \[секрет скрыт\]/);
  assert.equal((report.match(/\[скрыто при публикации: не относится к проекту\]/g) || []).length, 3);
  assert.match(report, /abcdef фушечка quim neralized/);
  assert.match(report, /Relative file docs\/experiment\/README\.md/);
  assert.ok(report.includes([repo, 'subdir', 'file.txt'].join('/')));
  assert.match(report, /\/c\/Work\/SampleRepo\/subdir\/file\.txt/);
  assert.equal((report.match(/\[путь вне проекта\]/g) || []).length, 5);
  const publishedLog = read('codex/task-1-codex.log');
  assert.equal((publishedLog.match(/\[скрыто при публикации: касалось файлов и путей вне проекта\]/g) || []).length, 2);
  assert.ok(publishedLog.includes('\nexec\n"[путь вне проекта]" -Command "Get-ChildItem \'' + repo + '\'"'));
  assert.match(publishedLog, /SAFE COMMAND OUTPUT/);
  assert.match(publishedLog, /\[скрыто при публикации: не относится к проекту\]\ncodex\nStatus DONE/);
  assert.doesNotMatch(publishedLog, /PRIVATE COMMAND OUTPUT|SAFE LOOKING OUTPUT|ADJACENT PRIVATE OUTPUT|Downloads|\r/);
  assert.match(read('codex/task-1-round1-report.md.bak'), /Round 1 backup/);
  assert.match(read('codex/task-1-review.diff'), /Example change/);
  assert.ok(fs.readdirSync(path.join(out, 'codex')).every(name => !name.startsWith('not-public')));
  const { codex } = JSON.parse(read('stats.json'));
  assert.deepEqual(codex, [
    { task: 'task-1', round: 0, model: 'gpt-synthetic', reasoningEffort: 'medium', cliVersion: 'v0.171.0',
      tokensUsed: 1234, wallTimeMs: 3250, wallTimeSource: 'log', finalStatus: 'Status DONE' },
    { task: 'task-1', round: 1, model: 'gpt-synthetic', reasoningEffort: 'high', cliVersion: 'v0.172.0',
      tokensUsed: 50, wallTimeMs: 3000, wallTimeSource: 'mtime', finalStatus: 'Status DONE_WITH_CONCERNS' },
  ]);
  assert.match(read('stats.md'), /\| \*\*Итого\*\* \| — \| — \| — \| — \| 1284 \| 6250 \|/);
  assert.equal(run('verify', out).status, 0);
});

test('collect sanitizes agy captures and hides whole JSON tool calls that reach outside the repo', t => {
  const { collect, plan, run, read, out } = fixtureRun(t);
  const absolute = ['C:', 'Outside', 'private.txt'].join('\\');
  const rows = [
    { event: 'tool', input: { filePath: repo + '/README.md' }, output: 'SAFE PATH' },
    { event: 'tool', input: { command: 'type "' + absolute + '"' }, output: 'HIDE COMMAND OUTPUT' },
    { event: 'tool', input: { paths: ['README.md', '../outside.txt'] }, output: 'HIDE MULTIPATH OUTPUT' },
    { event: 'tool', input: { cwd: 'docs/experiment', command: 'cat ../../README.md' }, output: 'SAFE RELATIVE' },
    { event: 'tool', input: { cwd: 'docs/experiment', command: 'cat ../../../outside.txt' }, output: 'HIDE TRAVERSAL OUTPUT' },
    { event: 'tool', input: { path: '/private' }, output: 'HIDE SINGLE SEGMENT' },
    { event: 'tool', input: { cwd: { path: '..' }, command: 'git status' }, output: 'HIDE EXTERNAL CWD' },
    { event: 'tool', input: { command: 'git status' }, result: { commandLine: 'cat ' + absolute }, output: 'HIDE NESTED' },
    { event: 'result', message: ['private', 'example.com'].join('@') },
  ];
  const serialized = rows.map(row => JSON.stringify(row));
  // An escaped slash must be inspected after JSON decoding.
  serialized[1] = serialized[1].replace('C:', 'C\\u003a');
  const log = 'task-8-agy.log';
  const stdout = 'task-8-agy.stdout.txt';
  fs.writeFileSync(path.join(plan, log), serialized.join('\r\n'));
  fs.writeFileSync(path.join(plan, stdout), serialized.slice(1, 2).concat(serialized.at(-1)).join('\n'));
  fs.writeFileSync(path.join(plan, 'task-9-agy.stdout.txt'), '');

  assert.match(run('verify', plan).stderr, /task-8-agy[.]stdout[.]txt:1: путь вне проекта/);
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  const published = read('codex/' + log).split('\n');
  const hidden = '[скрыто при публикации: касалось файлов и путей вне проекта]';
  assert.deepEqual(published, [
    serialized[0], hidden, hidden, serialized[3], hidden, hidden, hidden, hidden,
    JSON.stringify({ event: 'result', message: '[e-mail скрыт]' }),
  ]);
  assert.equal(read('codex/' + stdout), [hidden, published.at(-1)].join('\n'));
  assert.equal(read('codex/task-9-agy.stdout.txt'), '');
  assert.equal(JSON.parse(read('stats.json')).codex.some(row => row.task === 'task-8'), false);
  assert.equal(run('verify', out).status, 0);
});

test('collect publishes the handback and numeric session statistics from the inclusive time window', t => {
  const { collect, read, out, subagents, session } = fixtureRun(t);
  const result = collect('--subagents', subagents, '--since', since, '--until', until, '--session', session, '--session', session);
  assert.equal(result.status, 0, result.stderr);
  const names = fs.readdirSync(path.join(out, 'claude'));
  assert.deepEqual(names, ['01-синтетическое-ревью.md']);
  const report = read(`claude/${names[0]}`);
  assert.match(report, /Описание: Синтетическое ревью/);
  assert.match(report, /Модель: claude-synthetic/);
  assert.match(report, /Усилие: high/);
  assert.match(report, /13 \/ 9 \/ 8 \/ 7/);
  assert.match(report, /Вызовы инструментов: 2/);
  assert.match(report, /Длительность, мс: 5000/);
  assert.match(report, /PUBLIC HANDBACK/);
  assert.doesNotMatch(report, /UNPUBLISHED|LAST ASSISTANT REPORT/);
  const statsFile = read('stats.json');
  const { claude } = JSON.parse(statsFile);
  assert.deepEqual(claude.subagents[0].tokens, { input: 13, cacheRead: 9, cacheWrite: 8, output: 7 });
  assert.equal(claude.sessions.length, 2);
  assert.deepEqual(claude.sessions[0], {
    firstTimestamp: since,
    lastTimestamp: until,
    assistantTurns: 3,
    models: [
      { model: 'claude-synthetic', assistantTurns: 2, tokens: { input: 21, cacheRead: 13, cacheWrite: 8, output: 10 } },
      { model: 'claude-synthetic-lite', assistantTurns: 1, tokens: { input: 1, cacheRead: 0, cacheWrite: 0, output: 2 } },
    ],
  });
  const stats = read('stats.md');
  assert.match(stats, /Итого по сессии\*\* \| 22 \| 13 \| 8 \| 12 \| 3 \| 2026-12-08T10:00:00.000Z \| 2026-12-08T10:01:00.000Z/);
  assert.match(stats, /\| \*\*Итого\*\* \| 44 \| 26 \| 16 \| 24 \| 6 \|/);
  assert.doesNotMatch(stats + statsFile, /UNPUBLISHED|PUBLIC HANDBACK|session\.jsonl/);
});

test('collect uses the last assistant text when there is no handback', t => {
  const { collect, read, subagents } = fixtureRun(t);
  const file = path.join(subagents, 'agent-out.jsonl');
  fs.appendFileSync(file, '\n' + JSON.stringify({
    type: 'user', timestamp: '2026-12-08T09:00:04.000Z',
    message: { content: 'UNPUBLISHED LATER USER TEXT' },
  }));
  const result = collect('--subagents', subagents, '--since', '2026-12-08T09:00:00.000Z', '--until', '2026-12-08T10:00:05.001Z');
  assert.equal(result.status, 0, result.stderr);
  const report = read('claude/01-fallback-review.md');
  assert.match(report, /LAST ASSISTANT REPORT/);
  assert.doesNotMatch(report, /UNPUBLISHED|PUBLIC HANDBACK/);
});

test('verify reports each class from the unsanitized fixture without echoing private values', t => {
  const { dir, plan, run } = fixtureRun(t);
  const raw = path.join(dir, 'raw');
  fs.cpSync(plan, raw, { recursive: true });
  const result = run('verify', raw);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /task-1-codex\.log:11: путь вне проекта/);
  assert.match(result.stderr, /task-1-report\.md:1: личный e-mail/);
  assert.match(result.stderr, /task-1-report\.md:3: секрет/);
  assert.match(result.stderr, /task-1-report\.md:4: совпадение со списком исключений/);
  assert.match(result.stderr, /task-1-report\.md:5: совпадение со списком исключений/);
  assert.match(result.stderr, /task-1-report\.md:6: совпадение со списком исключений/);
  assert.doesNotMatch(result.stderr, /task-1-report\.md:[2789]:|example\.test|Downloads|fixtureOnly123|Quim NERAL/);
});

test('secrets, relative prose, case folding, and escaped paths use the same rules in both commands', t => {
  const { collect, run, read, plan, out } = fixtureRun(t);
  const text = [
    ['ghp_', 'github_pat_', 'xoxb-'].map(prefix => prefix + 'SyntheticKey').join(' ') +
      ' AKIA' + 'SYNTHETIC Bearer ' + 'synthetic.token',
    ['-----BEGIN', 'OPENSSH PRIVATE', 'KEY-----'].join(' '), 'SYNTHETIC KEY BODY', '-----END OPENSSH PRIVATE KEY-----',
    '"' + ['C:', 'Users', 'someone', 'Downloads', 'example.txt'].join('\\\\') + '"',
    '"' + repo.replaceAll('/', '\\') + '\\a.txt ' + ['C:', 'Users', 'someone', 'Downloads', 'second.txt'].join('\\') + '"',
    'https://example.test/a/path',
    'ABCdef Фушечка quim neralized',
    ['file:', '', '', 'C:', 'Users', 'someone', 'Downloads', 'fixture.txt'].join('/'),
    ['', 'opt', 'synthetic', 'fixture.txt'].join('/'),
  ].join('\n');
  fs.writeFileSync(path.join(plan, 'forms.md'), text);
  const verification = run('verify', plan);
  assert.equal(verification.status, 1);
  assert.match(verification.stderr, /forms\.md:1: секрет/);
  assert.match(verification.stderr, /forms\.md:2: секрет/);
  assert.match(verification.stderr, /forms\.md:5: путь вне проекта/);
  assert.match(verification.stderr, /forms\.md:6: путь вне проекта/);
  assert.doesNotMatch(verification.stderr, /forms\.md:[78]:/);
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  const output = read('codex/forms.md');
  assert.equal((output.match(/\[секрет скрыт\]/g) || []).length, 6);
  assert.equal((output.match(/\[путь вне проекта\]/g) || []).length, 4);
  assert.doesNotMatch(output, /Downloads|SYNTHETIC KEY BODY|SyntheticKey/);
  assert.match(output, /https:\/\/example\.test\/a\/path\nABCdef Фушечка quim neralized/);
  assert.equal(run('verify', out).status, 0);
});

test('collect fails if verify finds forbidden generated text and protects existing output', t => {
  const { collect, run, out, denylist } = fixtureRun(t);
  fs.mkdirSync(out);
  fs.appendFileSync(denylist, '\nwallTimeMs\n');
  const first = collect();
  assert.equal(first.status, 1);
  assert.match(first.stderr, /stats\.json:\d+: совпадение со списком исключений/);
  assert.deepEqual(fs.readdirSync(out), []);
  assert.equal(run('verify', out).status, 0);
  const existing = path.join(out, 'existing.txt');
  fs.writeFileSync(existing, 'Keep this file\n');
  const second = collect();
  assert.equal(second.status, 1);
  assert.match(second.stderr, /должна быть новой или пустой/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'Keep this file\n');
});

test('collect excludes a supplied session and denylist even if they are named as publishable text', t => {
  const { plan, out, session, denylist } = fixtureRun(t);
  const privateSession = path.join(plan, 'private-session.txt');
  const privateDenylist = path.join(plan, 'private-denylist.txt');
  fs.copyFileSync(session, privateSession);
  fs.copyFileSync(denylist, privateDenylist);
  const result = spawnSync(process.execPath, [
    tool, 'collect', '--plan', plan, '--out', out, '--repo', repo,
    '--session', privateSession, '--denylist', privateDenylist,
  ], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.readdirSync(path.join(out, 'codex')).every(name => !name.startsWith('private-')));
});

test('timeline publishes typed messages, visible replies, and action summaries in session order', t => {
  const { dir, session, denylist, run } = fixtureRun(t);
  const timestamp = new Date(Date.parse(since) + 1000).toISOString();
  const localTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const minute = localTime.format(new Date(timestamp));
  const row = (type, content, extra) => ({ type, timestamp, message: { role: type, content }, ...extra });
  const text = value => ({ type: 'text', text: value });
  const call = (name, input = {}, id = name) => ({ type: 'tool_use', name, input, id });
  const email = ['fixture', 'example.test'].join('@');
  const secret = ['sk', 'MockTimelineSecret012345'].join('-');
  const edit = call('Edit', { file_path: ['C:', 'Outside', 'PRIVATE_FILE.md'].join('\\'), new_string: 'HIDDEN_EDIT' });
  const visible = [
    { type: 'thinking', thinking: 'HIDDEN_REASONING' },
    { type: 'redacted_thinking', data: 'HIDDEN_REDACTED' },
    text('Проверю формат.\nContents of synthetic/CLAUDE.md (HIDDEN_INJECTION)'),
    call('Bash', { command: 'HIDDEN_BASH', description: 'Проверка формата' }),
    call('PowerShell', { command: 'HIDDEN_PS', description: 'Проверка файла' }),
    call('Agent', { prompt: 'HIDDEN_AGENT', description: 'Ревью', model: 'sonnet', effort: 'high' }),
    call('Skill', { skill: 'review', args: 'HIDDEN_SKILL_ARGS' }),
    edit,
    edit,
    call('Write', { file_path: [repo, 'Docs/Decision.md'].join('/'), content: 'HIDDEN_WRITE' }),
    call('Read', { file_path: 'Docs/Decision.md' }),
    call('mcp__Claude_Browser__navigate', { url: 'https://browser.example.test:8443/path?token=HIDDEN_QUERY#HIDDEN_HASH' }),
    call('Other', { description: 'HIDDEN_OTHER' }),
  ];
  const rows = [
    row('user', 'HIDDEN_OUT_OF_WINDOW', { timestamp: '2026-12-08T09:59:59.999Z' }),
    row('user', 'Начинаем.<system-reminder>\nHIDDEN_REMINDER\n</system-reminder>\n<pasted_content id="HIDDEN_ID">Текст вставки</pasted_content>'),
    row('user', [text('<task-notification>HIDDEN_TASK</task-notification>'), text('<agent-notification>HIDDEN_AGENT_NOTICE</agent-notification>')]),
    row('notification', 'HIDDEN_NOTICE'),
    row('user', [{ type: 'tool_result', content: 'HIDDEN_RESULT' }, text('HIDDEN_RESULT_NOTE')]),
    row('user', 'Base directory for this skill: HIDDEN_SKILL\nHIDDEN_BODY'),
    row('user', '<local-command-stdout>HIDDEN_LOCAL</local-command-stdout><command-name>HIDDEN_COMMAND</command-name>'),
    row('user', '<hook-output>HIDDEN_HOOK</hook-output>'),
    row('user', 'Contents of synthetic/MEMORY.md\nHIDDEN_MEMORY'),
    row('user', 'HIDDEN_META', { isMeta: true }),
    row('assistant', visible),
    row('user', [text('Уточнение в ходе работы.\nПочта ' + email + '\nКлюч ' + secret + '\nАБВ частное\nабвгд остаётся')]),
    row('assistant', [text('Готово.')], { timestamp: until }),
  ];
  fs.writeFileSync(session, rows.map(item => JSON.stringify(item)).join('\r\n'));
  const output = path.join(dir, 'timeline', 'timeline.md');
  const args = ['timeline', '--session', session, '--since', since, '--until', until, '--out', output];
  const result = run(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(output, 'utf8'), [
    '# Ход работы Claude', '',
    minute + ' **Владелец:** Начинаем.\nТекст вставки', '',
    minute + ' **Владелец:** [скрыто: служебная вставка]', '',
    minute + ' **Claude:** Проверю формат.', '',
    minute + ' **Действие:** Bash — Проверка формата', '',
    minute + ' **Действие:** PowerShell — Проверка файла', '',
    minute + ' **Действие:** Agent — Ревью — модель sonnet — усилие high', '',
    minute + ' **Действие:** Skill — review', '',
    minute + ' **Действие:** Edit — [путь вне проекта]', '',
    minute + ' **Действие:** Write — Docs/Decision.md', '',
    minute + ' **Действие:** Read — Docs/Decision.md', '',
    minute + ' **Действие:** mcp__Claude_Browser__navigate — browser.example.test:8443', '',
    minute + ' **Действие:** Other', '',
    minute + ' **Владелец:** Уточнение в ходе работы.\nПочта [e-mail скрыт]\nКлюч [секрет скрыт]\n' +
      '[скрыто при публикации: не относится к проекту]\nабвгд остаётся', '',
    localTime.format(new Date(until)) + ' **Claude:** Готово.', '',
  ].join('\n'));
  assert.equal(run('verify', path.dirname(output)).status, 0);
  fs.appendFileSync(denylist, '\nпубликации\n');
  const rejected = path.join(dir, 'rejected.md');
  const gate = run(...args.slice(0, -1), rejected);
  assert.equal(gate.status, 1);
  assert.match(gate.stderr, /rejected\.md:\d+: совпадение со списком исключений/);
  assert.equal(fs.existsSync(rejected), false);
});

function scanRepo(t) {
  const { dir, denylist } = fixtureRun(t);
  const work = path.join(dir, 'repo');
  fs.mkdirSync(work);
  const git = (...args) => {
    const result = spawnSync('git', ['-C', work, '-c', 'user.name=Synthetic',
      '-c', 'user.email=synthetic@users.noreply.github.com', ...args], { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '--initial-branch=main');
  const write = (name, content) => fs.writeFileSync(path.join(work, name), content);
  const stage = name => {
    const oid = git('hash-object', '-w', name);
    git('update-index', '--add', '--cacheinfo', '100644,' + oid + ',' + name);
  };
  const snapshot = (message, parent) => {
    const oid = git('commit-tree', git('write-tree'), '-m', message, ...(parent ? ['-p', parent] : []));
    git('update-ref', 'refs/heads/main', oid);
    return oid;
  };
  const scan = (...args) => {
    const result = spawnSync(process.execPath, [tool, 'scan', '--denylist', denylist, '--repo', work, ...args],
      { encoding: 'utf8' });
    assert.ifError(result.error);
    return result;
  };
  return { git, write, stage, snapshot, scan, work, denylist };
}

test('scan gates staged, tree and each commit, including a leak removed later', t => {
  const { write, stage, snapshot, scan } = scanRepo(t);
  const name = 'пример с пробелом.md';
  const clean = 'abcdef абвгд quim neralized\nclean\nчисто\n';
  const email = ['fixture', 'example.test'].join('@');
  const outside = ['C:', 'Outside', 'sample.txt'].join('/');
  const dirty = clean + 'АБВ\n' + outside + '\n' + email + '\n';
  write('.gitignore', 'ignored.txt\n');
  write('ignored.txt', dirty);

  write(name, clean);
  stage(name);
  const base = snapshot('Initial synthetic snapshot');
  write(name, dirty);
  write('untracked.md', dirty);
  const tree = scan('--tree');
  assert.equal(tree.status, 1);
  assert.deepEqual(new Set(tree.stderr.trim().split(/\r?\n/)), new Set([name, 'untracked.md'].flatMap(label => [
    label + ':4: совпадение со списком исключений',
    label + ':5: путь вне проекта',
    label + ':6: личный e-mail',
  ])));
  stage(name);
  const staged = scan('--staged');
  assert.equal(staged.status, 1);
  assert.equal(staged.stderr.trim().split(/\r?\n/).length, 3);
  const bad = snapshot('Plant synthetic violations', base);
  write('untracked.md', clean);
  write(name, clean);
  stage(name);
  const good = snapshot('Remove synthetic violations', bad);
  assert.equal(scan('--tree', '--staged').status, 0);
  const historical = scan('--range', base + '..' + good);
  assert.equal(historical.status, 1);
  for (const [line, reason] of [[4, 'совпадение со списком исключений'], [5, 'путь вне проекта'], [6, 'личный e-mail']]) {
    assert.ok(historical.stderr.includes(bad + ':' + name + ':' + line + ': ' + reason), historical.stderr);
    assert.ok(historical.stderr.includes(good + ':' + name + ':' + line + ': ' + reason), historical.stderr);
  }
  write(name, clean + 'More абвгд and ABCdef\n');
  stage(name);
  assert.equal(scan('--staged').status, 0);
  const cleanChange = snapshot('Add clean synthetic content', good);
  assert.equal(scan('--range', good + '..' + cleanChange).status, 0);
  assert.doesNotMatch(tree.stderr + staged.stderr + historical.stderr, /ignored\.txt|synthetic\.pdf|example\.test|Outside/);
});

test('scan rejects tracked names and the tracked exclusion file even with a neutral name', t => {
  const { write, stage, snapshot, scan, work } = scanRepo(t);
  write('nested-denyLIST.txt', 'clean\n');
  stage('nested-denyLIST.txt');
  write('terms.txt', 'synthetic-only-term\n');
  stage('terms.txt');
  snapshot('Synthetic tracked files');
  const result = spawnSync(process.execPath, [
    tool, 'scan', '--staged', '--repo', work, '--denylist', path.join(work, 'terms.txt'),
  ], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /nested-denyLIST\.txt:1: имя отслеживаемого файла содержит denylist/);
  assert.match(result.stderr, /\[имя скрыто\]:1: список исключений отслеживается Git/);
  assert.equal(scan('--staged').status, 1);
});

test('generated pre-push reads refs, uses the remote object or default-branch merge base, and chains', () => {
  const list = ['C:', 'A User', "don't open.txt"].join('/');
  const hook = hookScript(list, true);
  assert.equal(hookScript(list, true), hook);
  assert.ok(hook.startsWith('#!' + ['', 'bin', 'sh'].join('/') + '\n# publish-run managed pre-push\nset -eu\n'));
  for (const line of [
    "terms='" + ['C:', 'A User', "don'\\''t open.txt'"].join('/'),
    'while read -r local_ref local_oid remote_ref remote_oid; do',
    'base=$remote_oid',
    'default=$(git ls-remote -- "$2" HEAD)',
    'base=$(git merge-base "$local_oid" "$default") || exit 1',
    'scan --denylist "$terms" --repo "$root" --range "$base..$local_oid" --tree || exit 1',
    'hooks/pre-push.publish-run-original',
    'printf \'%s\\n\' "$refs" | "$previous" "$@"',
  ]) assert.ok(hook.includes(line), line);
  assert.doesNotMatch(hookScript(list, false), /publish-run-original|\$previous/);
});

test('pre-push script checks each supplied revision and propagates a scan failure without installing', t => {
  const { work, write, stage, snapshot, denylist } = scanRepo(t);
  write('sample.md', 'First\n');
  stage('sample.md');
  const base = snapshot('Base');
  write('sample.md', 'Second\n');
  stage('sample.md');
  const tip = snapshot('Tip', base);
  fs.mkdirSync(path.join(work, 'docs/experiment/tools'), { recursive: true });
  write('docs/experiment/tools/publish-run.js', [
    'const args = process.argv.slice(2);',
    'console.log(JSON.stringify(args));',
    'if (args.includes(process.env.SYNTHETIC_FAILED_RANGE)) process.exitCode = 1;',
  ].join('\n'));
  write('synthetic-pre-push.sh', hookScript(denylist, false));
  const input = [
    'refs/heads/main ' + tip + ' refs/heads/main ' + base,
    'refs/heads/older ' + base + ' refs/heads/new ' + '0'.repeat(tip.length),
    '',
  ].join('\n');
  const run = (failed, refs = input) => spawnSync('git', [
    '-C', work, '-c', 'alias.simulate=!sh synthetic-pre-push.sh', 'simulate', 'origin', '.',
  ], { encoding: 'utf8', input: refs, env: { ...process.env, SYNTHETIC_FAILED_RANGE: failed } });
  const success = run('');
  assert.ifError(success.error);
  assert.equal(success.status, 0, success.stderr);
  const args = success.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(args.map(item => item.slice(-3)), [
    ['--range', base + '..' + tip, '--tree'],
    ['--range', base + '..' + base, '--tree'],
  ]);
  const failure = run(base + '..' + tip);
  assert.equal(failure.status, 1, failure.stderr);
  assert.equal(failure.stdout.trim().split('\n').length, 1);
  const deletion = run('', '(delete) ' + '0'.repeat(tip.length) + ' refs/heads/old ' + tip + '\n');
  assert.equal(deletion.status, 0, deletion.stderr);
  assert.equal(JSON.parse(deletion.stdout).at(-1), '--tree');
  assert.ok(!deletion.stdout.includes('--range'));
});

test('Round 3 P1: timeline uses a text allowlist and suppresses service insertions', t => {
  const { dir, run, session } = fixtureRun(t);
  const tags = ['bash-input', 'bash-stdout', 'bash-stderr', 'ide_selection', 'ide_opened_file',
    'user-prompt-submit-hook', 'pre-save-hook-extra', 'any-new-envelope'];
  const blocks = tags.map(tag => '<' + tag + ' attr=">">HIDDEN</' + tag + '>').join('');
  const messages = [
    'Start. Начало. ' + blocks + '<pasted_content id="HIDDEN_ID">Owner paste. Вставка.</pasted_content> End. Конец.',
    'Keep this. Только начало.<unknown>HIDDEN UNTERMINATED',
    'Keep before malformed. До ошибки.<unknown attr="HIDDEN',
    [{ type: 'text', text: 'HIDDEN BEFORE' }, { type: 'text', text:
      'Contents of synthetic/CLAUDE.md (fixture):\nHIDDEN SETTINGS\n\nHIDDEN AFTER' }],
    'HIDDEN TOP\nContents of synthetic/MEMORY.md\nHIDDEN TAIL',
    'Contents of synthetic/other.txt\nHIDDEN GENERIC INSERTION',
    'HIDDEN INLINE Contents of synthetic/CLAUDE.md\nHIDDEN INLINE TAIL',
    '<pasted_content id="HIDDEN_ID">HIDDEN UNCLOSED PASTE',
    [{ type: 'unknown', text: 'HIDDEN NON-TEXT' }, { type: 'text', text: 'Plain text. Обычный текст.' }],
  ];
  fs.writeFileSync(session, messages.map(content => JSON.stringify({
    type: 'user', timestamp: since, message: { role: 'user', content },
  })).join('\n'));
  const out = path.join(dir, 'timeline-three.md');
  const result = run('timeline', '--session', session, '--since', since, '--until', until, '--out', out);
  assert.equal(result.status, 0, result.stderr);
  const rendered = fs.readFileSync(out, 'utf8');
  assert.match(rendered, /Start\. Начало\. Owner paste\. Вставка\. End\. Конец\./);
  assert.match(rendered, /Keep this\. Только начало\./);
  assert.match(rendered, /Keep before malformed\. До ошибки\./);
  assert.match(rendered, /Plain text\. Обычный текст\./);
  assert.equal(rendered.match(/\[скрыто: служебная вставка\]/g).length, 4);
  assert.doesNotMatch(rendered, /HIDDEN|pasted_content|any-new-envelope/);
});

test('Round 3 P11: nested system reminders preserve only text after the outer close', t => {
  const { dir, run, session } = fixtureRun(t);
  const values = [
    'Before. До. <system-reminder>HIDDEN OUTER<system-reminder>HIDDEN INNER</system-reminder>'
      + 'HIDDEN OUTER TAIL</system-reminder>After. После.',
    'Visible. Видно. <system-reminder><system-reminder>HIDDEN</system-reminder>HIDDEN UNCLOSED TAIL',
    '<pasted_content id="hidden">Typed. Вставка.<system-reminder>HIDDEN<system-reminder>HIDDEN'
      + '</system-reminder>HIDDEN TAIL</system-reminder>Kept. Осталось.</pasted_content>',
  ];
  fs.writeFileSync(session, values.map(content => JSON.stringify({
    type: 'user', timestamp: since, message: { role: 'user', content },
  })).join('\n'));
  const out = path.join(dir, 'nested.md');
  const result = run('timeline', '--session', session, '--since', since, '--until', until, '--out', out);
  assert.equal(result.status, 0, result.stderr);
  const rendered = fs.readFileSync(out, 'utf8');
  assert.match(rendered, /Before\. До\. After\. После\./);
  assert.match(rendered, /Visible\. Видно\./);
  assert.match(rendered, /Typed\. Вставка\.Kept\. Осталось\./);
  assert.doesNotMatch(rendered, /HIDDEN|system-reminder/);
});

test('Round 3 P2: exclusions match identifier boundaries, obfuscation, and phrases over lines', t => {
  const { plan, denylist, run, collect, read } = fixtureRun(t);
  fs.appendFileSync(denylist, '\nterm\nфраза пример\n');
  const rejected = [
    'term_db', 'my_term', 'myTermLoader', 'TermClient', 'TERMClient', 'term-tools', 'term.config',
    'quim_neral', 'QUIM-NERAL', 'quim    neral', 'quim\nneral', 'quim.\nneral',
    'te\u200brm', 'te\u00adrm', 'мойАбвКлиент', 'абв_код', 'фраза-пример', 'фраза\n   пример',
  ].flatMap(value => value.split('\n'));
  const clean = ['terminal', 'eterminal', 'абвгд', 'quim neralized', 'фраза примерная', 'перефраза_пример'];
  fs.writeFileSync(path.join(plan, 'words.md'), rejected.concat(clean).join('\n'));
  const dirty = run('verify', plan);
  assert.equal(dirty.status, 1);
  assert.deepEqual(dirty.stderr.trim().split(/\r?\n/).filter(line => line.startsWith('words.md:')),
    rejected.map((_, index) => 'words.md:' + (index + 1) + ': совпадение со списком исключений'));
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(read('codex/words.md').split('\n'), [
    ...rejected.map(() => '[скрыто при публикации: не относится к проекту]'), ...clean,
  ]);
});

test('Round 3 P3: only the two allowed noreply forms are published', t => {
  const { plan, collect, run, read } = fixtureRun(t);
  const permitted = ['123+Synthetic@users.noreply.github.com', ['noreply', 'anthropic.com'].join('@')];
  const rejected = [['writer', 'anthropic.com'], ['noreply', 'example.test'], ['writer', 'users.noreply.github.com.example'], ['writer', 'localhost']]
    .map(parts => parts.join('@'));
  fs.writeFileSync(path.join(plan, 'mail.md'), permitted.concat(rejected).join('\n'));
  assert.deepEqual(run('verify', plan).stderr.trim().split(/\r?\n/).filter(line => line.startsWith('mail.md:')),
    rejected.map((_, index) => 'mail.md:' + (index + 3) + ': личный e-mail'));
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(read('codex/mail.md').split('\n'), permitted.concat(rejected.map(() => '[e-mail скрыт]')));
});

test('Round 3 P4: every command rejects empty and comment-only exclusion lists', t => {
  const { dir, out, plan, session, denylist } = fixtureRun(t);
  const work = path.join(dir, 'git');
  assert.equal(spawnSync('git', ['init', work]).status, 0);
  const execute = (...args) => spawnSync(process.execPath, [tool, ...args, '--repo', work, '--denylist', denylist],
    { encoding: 'utf8' });
  const commands = [
    ['collect', '--plan', plan, '--out', out],
    ['verify', plan],
    ['timeline', '--session', session, '--since', since, '--until', until, '--out', path.join(dir, 'timeline.md')],
    ['scan', '--tree'],
    ['install-hook'],
  ];
  for (const list of ['', '  \n# only comments\n   # только комментарии\n\t']) {
    fs.writeFileSync(denylist, list);
    for (const args of commands) {
      const result = execute(...args);
      assert.equal(result.status, 1, args[0]);
      assert.match(result.stderr, /Список исключений пуст/, args[0]);
    }
  }
  assert.equal(fs.existsSync(path.join(work, '.git', 'hooks', 'pre-push')), false);
  assert.equal(fs.existsSync(out), false);
  fs.writeFileSync(denylist, '# comment\n  # комментарий\nsynthetic-term\n');
  assert.equal(execute('scan', '--tree').status, 0);
});

test('Round 3 P5: exec redaction includes traversal, output after bare roles, and whole denied blocks', t => {
  const { plan, collect, run, read } = fixtureRun(t);
  const block = (command, ...output) => ['exec', command, ' succeeded in 2ms:', ...output];
  const parent = '..';
  const lines = [
    ...block('Get-ChildItem ' + parent, 'HIDE PARENT COMMAND'),
    ...block('cd docs; cd ' + parent + '; cd ' + parent, 'HIDE CHANGE DIRECTORY'),
    ...block('Get-Content readme.md', 'HIDE ROLE PREFIX', 'codex', 'user', 'Path value ' + parent + '/outer.txt', 'HIDE ROLE TAIL'),
    ...block('Get-Content readme.md', 'HIDE TERM PREFIX', 'quim_neral', 'HIDE TERM TAIL'),
    ...block('Get-Content readme.md', 'HIDE ABSOLUTE PREFIX', 'C:' + '/Outside/Documents/item.txt', 'HIDE ABSOLUTE TAIL'),
    ...block('cd docs; Get-Content ' + parent + '/readme.md; cd ' + parent, 'SAFE RETURN'),
    ...block('Get-Content docs/' + parent + '/readme.md', 'SAFE PATH', 'user', 'SAFE ROLE OUTPUT'),
    'codex', 'Status DONE', 'tokens used', '12', '',
  ];
  fs.writeFileSync(path.join(plan, 'task-8-codex.log'), lines.join('\r\n'));
  fs.writeFileSync(path.join(plan, 'task-9-codex.log'), ['exec', 'Get-ChildItem ' + parent, 'HIDE INTERRUPTED'].join('\n'));
  const launcher = '"' + ['C:', 'Windows', 'System32', 'powershell.exe'].join('\\') + '" -Command ';
  fs.writeFileSync(path.join(plan, 'task-10-codex.log'), [
    'exec', launcher + '"Get-ChildItem ' + parent + '"',
    ...block(launcher + '"Get-Content readme.md"', 'HIDE INTERLEAVED FIRST'),
    ' succeeded in 3ms:', 'HIDE INTERLEAVED TAIL',
    ...block('Get-Content readme.md', 'SAFE AFTER PARALLEL'),
  ].join('\n'));
  assert.match(run('verify', plan).stderr, /task-8-codex\.log:1: путь вне проекта/);
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  const output = read('codex/task-8-codex.log');
  assert.equal(output.match(/касалось файлов и путей вне проекта/g).length, 4);
  assert.equal(output.match(/не относится к проекту/g).length, 1);
  assert.match(output, /SAFE RETURN[\s\S]+SAFE PATH\nuser\nSAFE ROLE OUTPUT\ncodex\nStatus DONE/);
  assert.doesNotMatch(output, /HIDE|outer\.txt|Outside|quim_neral|\r/);
  assert.doesNotMatch(read('codex/task-9-codex.log'), /HIDE|Get-ChildItem/);
  const parallel = read('codex/task-10-codex.log');
  assert.match(parallel, /SAFE AFTER PARALLEL/);
  assert.doesNotMatch(parallel, /HIDE INTERLEAVED/);
});

test('Round 3 P6: environment, rooted, UNC, and URL paths redact through spaces', t => {
  const { plan, collect, run, read } = fixtureRun(t);
  const back = '\\';
  const bad = [
    '$' + 'env:USERPROFILE' + back + 'profile.txt', '$' + 'env:APPDATA', ['','APPDATA',''].join('%'),
    ['','LOCALAPPDATA',''].join('%'), '%' + 'FIXTURE_ROOT%' + back + 'nested.txt',
    '$' + 'env:FIXTURE_ROOT' + back + 'nested.txt', back + 'Users' + back + 'hidden.txt',
    back + 'Windows' + back + 'Hidden Name.txt', '/' + '/sample-share/dir/Hidden Name.txt',
    back.repeat(2) + 'sample-share' + back + 'dir' + back + 'Hidden Name.txt',
    'https://example.test/' + 'C:' + '/Users/User Folder/Hidden Name.txt',
    'https://example.test/' + 'C%3A/Users/User%20Folder/Hidden%20Name.txt',
    'https://example.test/' + '/sample-share/dir/Hidden Name.txt',
    'C:' + back + 'Users' + back + 'User Folder' + back + 'Hidden Name.txt',
  ];
  const clean = ['https://example.test/help/path', 'docs/Visible Name.md', repo + '/Visible Name.md'];
  fs.writeFileSync(path.join(plan, 'formats.md'), bad.map(value => value + ' | SAFE').concat(clean).join('\n'));
  const problems = run('verify', plan).stderr.trim().split(/\r?\n/).filter(line => line.startsWith('formats.md:'));
  assert.deepEqual(problems, bad.map((_, index) => 'formats.md:' + (index + 1) + ': путь вне проекта'));
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  const output = read('codex/formats.md').split('\n');
  assert.deepEqual(output.slice(bad.length), clean);
  assert.ok(output.slice(0, bad.length).every(line => line.endsWith('[путь вне проекта] | SAFE')));
  assert.doesNotMatch(output.join('\n'), /Hidden Name|User Folder|nested\.txt|FIXTURE_ROOT|sample-share/);
});

test('Round 3 P7: shared scans catch key material, password values, and public IPv4', t => {
  const { plan, collect, run, read } = fixtureRun(t);
  const dirty = [
    'Private' + 'Key = FIXTURE_WIREGUARD_01==',
    'Preshared' + 'Key = FIXTURE_WIREGUARD_02==',
    'PuTTY-User-' + 'Key-File-3: ssh-ed25519',
    'Private-' + 'Lines: 2',
    'FIXTURE_PUTTY_FIRST',
    'FIXTURE_PUTTY_SECOND',
    'Private-' + 'MAC: fixturemac',
    'Private-' + 'Lines: 1',
    'FIXTURE_STANDALONE',
    'Private-' + 'MAC: standalone',
    ['ey' + 'Jheader', 'ey' + 'Jclaim', 'fixture-signature'].join('.'),
    'AI' + 'za' + 'A'.repeat(35),
    ...['ghs', 'gho', 'ghu', 'ghr'].map(prefix => prefix + '_FIXTURE_ONLY'),
    'gl' + 'pat-' + 'FIXTURE_ONLY',
    'pass' + 'word=' + '"FIXTURE WITH SPACES"',
    'pass' + 'wd: ' + 'FIXTURE_PASSWD',
    'pw' + 'd=' + 'FIXTURE_PWD',
    [93, 184, 216, 34].join('.'),
  ];
  const clean = [
    'sk' + '-learn', 'sk' + '-' + 'A'.repeat(19), 'password =', 'passwd:', 'quoted="sample"',
    ...[[10, 4, 5, 6], [127, 0, 0, 1], [172, 16, 5, 6], [192, 168, 0, 1],
      [192, 0, 2, 1], [198, 51, 100, 8], [203, 0, 113, 1]].map(parts => parts.join('.')),
    'Ordinary text. Обычный текст.',
  ];
  fs.writeFileSync(path.join(plan, 'patterns.md'), dirty.concat(clean).join('\n'));
  const check = run('verify', plan);
  assert.equal(check.status, 1);
  const problemLines = check.stderr.trim().split(/\r?\n/).flatMap(line => /^patterns\.md:(\d+): секрет$/.exec(line)?.[1] ?? []);
  assert.deepEqual(problemLines.map(Number), [1, 2, 3, 4, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  const output = read('codex/patterns.md');
  assert.match(output, /\[секрет скрыт\]/);
  assert.doesNotMatch(output, /FIXTURE|fixture|WireGuard|Putty/i);
  assert.ok(output.endsWith(clean.join('\n')));
});

test('Round 3 P8: tree and range decode UTF-16 in both byte orders with or without a BOM', t => {
  const { write, stage, snapshot, scan } = scanRepo(t);
  const base = snapshot('Empty synthetic base');
  const fixture = (text, bigEndian, bom) => {
    const bytes = Buffer.from((bom ? '\ufeff' : '') + text, 'utf16le');
    return bigEndian ? bytes.swap16() : bytes;
  };
  const names = ['le-bom.txt', 'be-bom.txt', 'le-plain.txt', 'be-plain.txt', 'clean.txt'];
  for (const [index, name] of names.entries()) {
    write(name, fixture(index === 4 ? 'Clean abcdef абвгд\n' : 'English preface\nABC and АБВ\n', index % 2, index < 2));
    stage(name);
  }
  const staged = scan('--staged');
  const tip = snapshot('Snapshot with alternate encodings', base);
  for (const result of [scan('--tree'), staged, scan('--range', base + '..' + tip)]) {
    assert.equal(result.status, 1, result.stderr);
    for (const name of names.slice(0, 4)) assert.ok(result.stderr.includes(name + ':2: совпадение'), result.stderr);
    assert.doesNotMatch(result.stderr, /clean\.txt|двоичный/);
  }
});

test('Round 3 P8: tree and range block binary or PDF content unless the exact path is allowed', t => {
  const { work, write, stage, snapshot, scan } = scanRepo(t);
  const base = snapshot('Empty synthetic base');
  const files = ['media.dat', 'disguised.txt', 'suffix.pdf'];
  write(files[0], Buffer.from([0x00, 0xff, 0xfe, 0x03]));
  write(files[1], '%PDF-1.0\n');
  write(files[2], 'synthetic PDF path\n');
  files.forEach(stage);
  const tip = snapshot('Add binaries and PDF samples', base);
  const range = base + '..' + tip;
  const assertFailures = (results, names) => {
    for (const result of results) {
      assert.equal(result.status, 1, result.stderr);
      for (const name of names) assert.ok(result.stderr.includes(name + ':1: двоичный файл или PDF'), result.stderr);
    }
  };
  assertFailures([scan('--tree'), scan('--range', range)], files);
  fs.mkdirSync(path.join(work, 'docs/experiment/tools'), { recursive: true });
  const allow = 'docs/experiment/tools/publish-binary-allowlist.txt';
  write(allow, '# synthetic exceptions\n' + files.slice(0, 2).join('\n') + '\n');
  const partiallyAllowed = [scan('--tree'), scan('--range', range)];
  assertFailures(partiallyAllowed, files.slice(2));
  for (const result of partiallyAllowed) assert.doesNotMatch(result.stderr, /media\.dat|disguised\.txt/);
  write(allow, files.join('\n') + '\n');
  for (const result of [scan('--tree'), scan('--range', range)]) assert.equal(result.status, 0, result.stderr);
  write('media.dat', 'ABC\n');
  assert.match(scan('--tree').stderr, /media\.dat:1: совпадение/);
});

test('Round 3 P8: range checks annotated tags and raw author and committer identities', t => {
  const { git, snapshot, scan, work } = scanRepo(t);
  const base = snapshot('Clean base');
  const tip = snapshot('Clean commit', base);
  git('tag', '-a', 'annotated-clean', '-m', 'Plain text. Обычный текст.', tip);
  git('tag', 'lightweight', tip);
  assert.equal(scan('--range', base + '..' + tip).status, 0);
  git('tag', '-a', 'annotated-dirty', '-m', 'Note with quim neral and АБВ', tip);
  const tag = scan('--range', base + '..' + tip);
  assert.equal(tag.status, 1);
  assert.match(tag.stderr, /refs\/tags\/annotated-dirty:\d+: совпадение/);
  assert.doesNotMatch(tag.stderr, /annotated-clean|lightweight|quim neral/);
  const identities = spawnSync('git', ['-C', work, 'commit-tree', git('write-tree'), '-m', 'Clean message', '-p', tip], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'ABC Owner', GIT_AUTHOR_EMAIL: ['author', 'example.test'].join('@'),
      GIT_COMMITTER_NAME: 'АБВ Creator', GIT_COMMITTER_EMAIL: ['committer', 'example.test'].join('@') },
  });
  assert.ifError(identities.error);
  assert.equal(identities.status, 0, identities.stderr);
  const range = scan('--range', tip + '..' + identities.stdout.trim());
  assert.equal(range.status, 1);
  for (const [line, reason] of [[1, 'совпадение'], [2, 'личный e-mail'], [3, 'совпадение'], [4, 'личный e-mail']]) {
    assert.ok(range.stderr.includes(':[коммит]:' + line + ': ' + reason), range.stderr);
  }
  assert.doesNotMatch(range.stderr, /example\.test|ABC Owner|АБВ Creator/);
});

test('Round 3 P9: collect reports skipped private paths and refuses a private plan', t => {
  const { collect, plan, dir, out, run } = fixtureRun(t);
  fs.writeFileSync(path.join(plan, 'Private-notes.md'), 'HIDDEN PREFIX');
  fs.mkdirSync(path.join(plan, 'outer', 'PRIVATE', 'inner'), { recursive: true });
  fs.writeFileSync(path.join(plan, 'outer', 'PRIVATE', 'inner', 'report.md'), 'HIDDEN SEGMENT');
  fs.mkdirSync(path.join(plan, 'privacy'));
  fs.writeFileSync(path.join(plan, 'privacy', 'visible.md'), 'Public text. Открытый текст.');
  const result = collect();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr.match(/пропущен личный файл или папка/g).length, 2);
  assert.deepEqual(fs.readdirSync(path.join(out, 'codex', 'privacy')), ['visible.md']);
  assert.equal(fs.existsSync(path.join(out, 'codex', 'outer')), false);
  assert.equal(fs.existsSync(path.join(out, 'codex', 'Private-notes.md')), false);
  assert.doesNotMatch(result.stderr, /Private-notes|HIDDEN/);
  const restricted = path.join(dir, '.superpowers', 'private', 'synthetic-plan');
  fs.mkdirSync(restricted, { recursive: true });
  fs.writeFileSync(path.join(restricted, 'item.md'), 'HIDDEN PLAN');
  const newOut = path.join(dir, 'rejected');
  const refusal = run('collect', '--plan', restricted, '--out', newOut);
  assert.equal(refusal.status, 1);
  assert.match(refusal.stderr, /План находится в закрытой служебной папке/);
  assert.equal(fs.existsSync(newOut), false);
});

test('Round 3 P10: scan blocks forbidden substrings in tracked directory and file names', t => {
  const { work, write, stage, snapshot, scan } = scanRepo(t);
  const base = snapshot('Empty synthetic base');
  const clean = 'policy/notes.md';
  fs.mkdirSync(path.join(work, 'policy'));
  write(clean, 'Public text. Открытый текст.');
  stage(clean);
  assert.equal(scan('--staged').status, 0);
  const names = ['nested-DenyList.txt', 'supplemental-Deny-List/notes.md', 'mySecretArea/changes.md'];
  for (const name of names) {
    fs.mkdirSync(path.join(work, path.dirname(name)), { recursive: true });
    write(name, 'Public text. Открытый текст.');
    stage(name);
  }
  const tip = snapshot('Add synthetic names', base);
  for (const result of [scan('--tree'), scan('--range', base + '..' + tip)]) {
    assert.equal(result.status, 1, result.stderr);
    for (const name of names) assert.ok(result.stderr.includes(name + ':1: имя отслеживаемого файла'), result.stderr);
    assert.doesNotMatch(result.stderr, /policy\/notes\.md/);
  }
});

test('L3: timeline replaces a context-compaction summary with one line and shows paste-only messages', t => {
  const { dir, run, session } = fixtureRun(t);
  const minute = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(since));
  const summary = 'This session is being continued from a previous conversation that ran out of context. HIDDEN_SUMMARY';
  const messages = [
    'Первое. Сообщение.',
    summary,
    [{ type: 'text', text: summary + '\n<pasted_content>HIDDEN_NESTED</pasted_content>' }],
    '  \n<pasted_content id="p1">Только вставка. Строка.</pasted_content>\n  ',
    '<pasted_content>Первая часть.\nАБВ частное</pasted_content>',
    'Свои слова. <pasted_content>Чужая вставка.</pasted_content>',
    [{ type: 'text', text: '<pasted_content>Блок один.</pasted_content>' }, { type: 'text', text: '<pasted_content>Блок два.</pasted_content>' }],
  ];
  fs.writeFileSync(session, messages.map(content => JSON.stringify({
    type: 'user', timestamp: since, message: { role: 'user', content },
  })).join('\n'));
  const out = path.join(dir, 'l3.md');
  const result = run('timeline', '--session', session, '--since', since, '--until', until, '--out', out);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(out, 'utf8'), [
    '# Ход работы Claude', '',
    minute + ' **Владелец:** Первое. Сообщение.', '',
    minute + ' — сжатие контекста —', '',
    minute + ' — сжатие контекста —', '',
    minute + ' **Владелец:** Только вставка. Строка.', '',
    minute + ' **Владелец:** Первая часть.\n[скрыто при публикации: не относится к проекту]', '',
    minute + ' **Владелец:** Свои слова. Чужая вставка.', '',
    minute + ' **Владелец:** Блок один.\nБлок два.', '',
  ].join('\n'));
});
