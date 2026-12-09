'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const PUBLIC_EXTENSIONS = new Set(['.md', '.txt', '.log', '.diff', '.bak']);
const LOG = /\.log(?:\.bak)?$/i;
const AGY_LOG = /(?:^|\/)task-\d+-agy\.(?:log|stdout\.txt)$/i;
const REDACTED = {
  block: '[скрыто при публикации: касалось файлов и путей вне проекта]',
  path: '[путь вне проекта]',
  email: '[e-mail скрыт]',
  secret: '[секрет скрыт]',
  deny: '[скрыто при публикации: не относится к проекту]',
  insertion: '[скрыто: служебная вставка]',
};
const REASONS = {
  path: 'путь вне проекта',
  email: 'личный e-mail',
  secret: 'секрет',
  deny: 'совпадение со списком исключений',
};
const USAGE_FIELDS = {
  input: 'input_tokens',
  cacheRead: 'cache_read_input_tokens',
  cacheWrite: 'cache_creation_input_tokens',
  output: 'output_tokens',
};
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/i;
const EMAIL = /[\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~-]+@(?:(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+|\[(?:IPv6:)?[\da-f.:]+\]|localhost\b)/giu;
const SECRETS = [
  /-----BEGIN [\w -]*\bKEY-----[\s\S]*?(?:-----END [\w -]*\bKEY-----|$)/gi,
  /(?:^|[ \t"',;{])PuTTY-User-Key-File-[^\n]*(?:\n[\s\S]*?)?(?:^[ \t]*Private-MAC[ \t]*:[^\n]*|$(?![\s\S]))/gim,
  /(?:^|[\s"',;{])(?:Private-MAC[ \t]*:[^\n]*|Private-Lines[ \t]*:[ \t]*(\d+)[^\n]*)/gim,
  /\b(?:PrivateKey|PresharedKey|password|passwd|pwd)["']?[ \t]*[:=][ \t]*(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;}\]]+)/gi,
  /\b(?:sk-[\w-]{20,}|gh[psour]_\w+|github_pat_\w+|xox[a-z]-[\w-]+|AKIA[A-Z0-9]+|Bearer[ \t]+[A-Za-z0-9_.~+/=-]+|AIza[\w-]{20,}|glpat-[\w-]+)(?![\w-])/gi,
  /\beyJ[\w-]*\.eyJ[\w-]*\.[\w-]+\b/g,
];
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/g;
const INVISIBLE = /[\u00ad\p{Cf}]/gu;
const PATH_START = /https?:\/\/[^/\s<>"'\\\x60?#]+|file:\/{2,}|(?<![\p{L}\p{N}_])(?:[a-z]:(?:\\+|\/(?!\/))|~(?=[/\\])|%[\w]+%|\$env:[\w]+|\$\{HOME\}|\$HOME\b)|(?<![\p{L}\p{N}_./\\-])(?:[\\/]{2,}(?=[\p{L}\p{N}?.-]+[\\/]+[\p{L}\p{N}.$_-])|\\(?=(?:[\p{L}\p{N}.$_ -]+\\+[\p{L}\p{N}.$_-]|(?:Users|Windows|ProgramData)\b))|\/(?=(?:[\p{L}\p{N}._~%-]+\/|(?:dev|etc|tmp|home|var|usr|opt|bin|root|mnt|proc|srv|Users|Windows)\b)))/giu;
const EXEC_START = /^(?:exec(?:$|[ \t]+\S)|command(?:$|:)|(?:functions\.)?exec_command\s*\()/i;
const EXEC_RESULT = /^[ \t]+(?:succeeded|exited \d+|failed) in \d+(?:\.\d+)?(?:ms|s|m):[ \t]*$/i;
const ROLE = /^(?:codex|assistant|user|thinking|system|tool)$/i;
const STATUS = /^(?:#+\s*)?(?:\*{1,2})?(?:(?:status|статус|DONE_WITH_CONCERNS|DONE|BLOCKED|NEEDS_CONTEXT)(?![\p{L}\p{N}_]))/iu;
const TOKENS_USED = /^tokens used(?:[ \t]*:[ \t]*[\d, \u00a0\u202f]+)?[ \t]*$/i;
const SHELL_WRAPPER = /^["'](?<executable>[a-z]:[^"'\n]+[\\/](?:powershell|pwsh|cmd|bash)\.exe)["'][ \t]+(?:-Command|\/c|-lc)(?=\s)/i;

function normalizeText(text) {
  return text.replace(/\r\n?/g, '\n')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function decodeBytes(bytes) {
  const bom = bytes.subarray(0, 2).toString('hex');
  let encoding = { fffe: 'utf-16le', feff: 'utf-16be' }[bom];
  if (!encoding && bytes.length % 2 === 0 && bytes.includes(0)) {
    const zeros = [0, 0];
    const ascii = [0, 0];
    for (let index = 0; index < bytes.length; index++) {
      if (bytes[index] !== 0) continue;
      zeros[index % 2]++;
      const other = bytes[index ^ 1];
      if ((other >= 32 && other <= 126) || [9, 10, 13].includes(other)) ascii[index % 2]++;
    }
    const pairs = bytes.length / 2;
    if (ascii[0] >= 2 && zeros[0] > pairs / 5 && zeros[1] === 0) encoding = 'utf-16be';
    if (ascii[1] >= 2 && zeros[1] > pairs / 5 && zeros[0] === 0) encoding = 'utf-16le';
  }
  let text;
  try {
    text = normalizeText(new TextDecoder(encoding || 'utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  return /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text) || /^\s*%PDF-/i.test(text) ? null : text;
}

function decodeText(file) {
  return decodeBytes(fs.readFileSync(file));
}

function requiredText(file, label) {
  const text = decodeText(file);
  if (text === null) throw new Error(`${label}: ожидается текстовый файл`);
  return text;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function comparablePath(value, preserveCase = false) {
  const unc = /^(?:\\{2,}|\/\/[^/])/.test(value);
  const normalized = value.replace(/\\+/g, '/');
  if (unc) return '/' + path.posix.normalize(normalized).replace(/\/$/, '');
  const drive = normalized.match(/^(?:([a-z]):(?=\/)|\/([a-z])(?=\/|$))/i);
  if (drive) {
    const tail = normalized.slice(drive[0].length);
    const absolute = path.posix.normalize(tail || '/').replace(/\/$/, '') || '/';
    return (drive[1] || drive[2]).toLowerCase() + ':' + (preserveCase ? absolute : absolute.toLowerCase());
  }
  return path.posix.normalize(normalized).replace(/\/$/, '') || '/';
}

function isWithin(candidate, root) {
  return candidate === root || candidate.startsWith(root.endsWith('/') ? root : `${root}/`);
}

function pathRanges(line, repo) {
  const ranges = [];
  const matcher = new RegExp(PATH_START);
  let urlEnd = 0;
  let covered = 0;
  for (let match; (match = matcher.exec(line));) {
    const start = match.index;
    const prefix = match[0];
    if (/^https?:/i.test(prefix)) {
      const suffix = line.slice(matcher.lastIndex);
      urlEnd = matcher.lastIndex + suffix.match(/^[^\s<>"'\x60]*/u)[0].length;
      if (/^(?:[/\\]{2}|\/(?:[a-z]%3a|[a-z]:%2f|%5c|%2f%2f))/i.test(suffix)) {
        const pathStart = matcher.lastIndex;
        const end = pathStart + suffix.match(/^[^<>"'\x60|)\]}]*/u)[0].trimEnd().length;
        ranges.push({ start: pathStart, end });
        covered = end;
      }
      continue;
    }
    if (start < urlEnd && /^\/[^/]/.test(line.slice(start))
      && !/^\/[a-z]\/(?:Users|Windows|Program[ %])/i.test(line.slice(start))) continue;
    const wide = /^(?:file:|[a-z]:|[\\/]{2}|\\)/i.test(prefix);
    const quote = line[start - 1];
    const quotedEnd = /["'\x60]/.test(quote ?? '') ? line.indexOf(quote, matcher.lastIndex) : -1;
    const rest = line.slice(matcher.lastIndex, quotedEnd < 0 ? undefined : quotedEnd);
    const tail = rest.match(wide || quotedEnd >= 0 ? /^[^<>"'\x60|)\]}]*/u : /^[^\s<>"'\x60|;,)\]}]*/u)[0];
    const end = matcher.lastIndex + tail.trimEnd().length;
    const candidate = line.slice(start, end)
      .replace(/^file:\/\/(?:\/(?=[a-z]:)|localhost(?=\/))?/i, '');
    const ambiguous = /^(?:~|%|\$|\\(?!\\))/i.test(candidate);
    if (start >= covered && (ambiguous || !isWithin(comparablePath(candidate), repo))) {
      ranges.push({ start, end });
      covered = end;
    }
  }
  return ranges;
}

function splitIdentifier(text) {
  return text.replace(/([\p{Ll}\p{N}])(?=\p{Lu})|(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1$2 ')
    .replace(/[_.-]/g, ' ');
}

function denyPattern(terms) {
  const alternatives = [...terms].sort((a, b) => b.length - a.length).map(term => term.trim().split(/\s+/u).map(escapeRegex).join('\\s+'));
  return new RegExp('(?=(?<![\\p{L}\\p{N}\\p{M}_])(' + alternatives.join('|') + ')(?![\\p{L}\\p{N}\\p{M}_]))', 'giu');
}

function buildRules(denylist, repo) {
  const terms = denylist.split('\n').map(line => line.replace(INVISIBLE, '').trim())
    .filter(line => line && !line.startsWith('#'));
  if (!terms.length) throw new Error('Список исключений пуст: добавьте хотя бы одно слово или фразу');
  const identifiers = terms.map(splitIdentifier).filter(term => term.trim());
  return {
    deny: denyPattern(terms),
    identifiers: identifiers.length ? denyPattern(identifiers) : null,
    repo: comparablePath(repo),
  };
}

function denyRanges(lines, rules) {
  const denied = new Set();
  for (const [pattern, normalize] of [[rules.deny, line => line], [rules.identifiers, splitIdentifier]]) {
    if (!pattern) continue;
    const normalized = lines.map(line => normalize(line.replace(INVISIBLE, '')));
    const starts = [];
    let offset = 0;
    for (const line of normalized) {
      starts.push(offset);
      offset += line.length + 1;
    }
    let line = 0;
    for (const match of normalized.join('\n').matchAll(pattern)) {
      while (starts[line + 1] <= match.index) line++;
      denied.add(line);
      const end = match.index + match[1].length;
      for (let next = line + 1; starts[next] < end; next++) denied.add(next);
    }
  }
  return denied;
}

function isPublicIpv4(value) {
  const [a, b, c, d] = value.split('.').map(Number);
  if ([a, b, c, d].some(octet => octet > 255)) return false;
  return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113));
}

function findRanges(text, rules) {
  const ranges = [];
  for (const pattern of SECRETS) {
    for (const match of text.matchAll(pattern)) {
      let end = match.index + match[0].length;
      if (match[1]) {
        const lines = text.slice(end).split('\n', Number(match[1]) + 1);
        end += lines.join('\n').length;
      }
      const start = match.index + (match[0].match(/^[\s"',;{]/)?.[0].length ?? 0);
      ranges.push({ start, end, type: 'secret' });
    }
  }
  for (const match of text.matchAll(IPV4)) {
    if (isPublicIpv4(match[0])) ranges.push({ start: match.index, end: match.index + match[0].length, type: 'secret' });
  }
  for (const match of text.matchAll(EMAIL)) {
    if (/@users\.noreply\.github\.com$|^noreply@anthropic\.com$/i.test(match[0])) continue;
    ranges.push({ start: match.index, end: match.index + match[0].length, type: 'email' });
  }
  const lines = text.split('\n');
  const denied = denyRanges(lines, rules);
  let offset = 0;
  for (const [index, line] of lines.entries()) {
    if (denied.has(index)) ranges.push({ start: offset, end: offset + line.length, type: 'deny' });
    for (const { start, end } of pathRanges(line, rules.repo)) {
      ranges.push({ start: offset + start, end: offset + end, type: 'path' });
    }
    offset += line.length + 1;
  }
  return ranges;
}

function isTimestampLine(line) {
  const clean = line.trim().replace(/^\[|\]$/g, '');
  return Number.isFinite(timestamp(clean));
}

function execBlocks(text) {
  const lines = [...text.matchAll(/^.*$/gm)];
  const footer = lines.findLastIndex(({ 0: line }, index) => TOKENS_USED.test(line)
    && (/:[ \t]*\d/.test(line) || /^[\d, \u00a0\u202f]+$/.test(lines[index + 1]?.[0] ?? ''))
    && lines.slice(index + (line.includes(':') ? 1 : 2)).every(item => !item[0].trim()));
  const starts = new Set();
  let nextHeader = Infinity;
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index][0];
    if (EXEC_RESULT.test(line)) nextHeader = index;
    if (!EXEC_START.test(line)) continue;
    const command = lines[index + 1]?.[0];
    const commandLine = /^exec$|^command$/i.test(line) ? command?.trim() : line;
    if (index < nextHeader && Number.isFinite(nextHeader) && commandLine && commandLine !== ':'
      && !ROLE.test(commandLine) && !EXEC_RESULT.test(commandLine)
      && (commandLine === line || !EXEC_START.test(commandLine))
      && (!starts.has(nextHeader) || SHELL_WRAPPER.test(commandLine))) {
      starts.add(index);
      nextHeader = index;
    }
  }
  const blocks = [];
  let active;
  let pending = 0;
  for (const [index, { 0: line, index: offset }] of lines.entries()) {
    // An interrupted exec can lack a result header. Never use an ambiguous marker to end a block.
    const exec = starts.has(index) || (!active && EXEC_START.test(line));
    // Bare role names can occur in subprocess stdout. Only a structured final status has a footer.
    const final = footer > index && /^(?:codex|assistant)$/i.test(line) && STATUS.test(lines[index + 1]?.[0] ?? '')
      && lines.slice(index + 2, footer).every(item => !item[0].trim() || isTimestampLine(item[0]));
    if (active && EXEC_RESULT.test(line)) pending = Math.max(0, pending - 1);
    // Parallel commands can be logged before any of their outputs. Treat them as one block.
    if (active && ((exec && pending === 0) || final || footer === index)) {
      blocks.push({ ...active, end: offset - 1 });
      active = undefined;
      pending = 0;
    }
    if (exec) {
      active ??= { start: offset, commands: [] };
      active.commands.push(offset);
      pending++;
    }
  }
  if (active) blocks.push({ ...active, end: text.length });
  return blocks;
}

const RELATIVE_PARENT = /(?<![\p{L}\p{N}_./\\-])(?:[\p{L}\p{N}_.-]+[\\/]+)*\.\.(?=$|[\\/\s"'\x60|,;)\]}>])(?:[\\/]+[\p{L}\p{N}_.-]+)*/gu;
const CHANGE_DIR = /(?:^|[;&|("\n])\s*(?:cd(?:[ \t]+\/d)?|chdir|Set-Location|Push-Location)\s+(?:-LiteralPath\s+|-Path\s+)?(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"';&|)]+))/gi;

function escapesRepo(text, repo, cwd = repo) {
  const lines = text.split('\n');
  const result = lines.findIndex(line => EXEC_RESULT.test(line));
  const command = (result < 0 ? lines : lines.slice(0, result)).join('\n');
  let offset = 0;
  for (const change of command.matchAll(CHANGE_DIR)) {
    const parents = command.slice(offset, change.index).matchAll(RELATIVE_PARENT);
    if ([...parents].some(match => !isWithin(comparablePath(cwd + '/' + match[0]), repo))) return true;
    const directory = change[1] ?? change[2] ?? change[3];
    cwd = comparablePath(/^(?:[a-z]:)?[\\/]/i.test(directory) ? directory : cwd + '/' + directory);
    if (!isWithin(cwd, repo)) return true;
    offset = change.index + change[0].length;
  }
  const remaining = command.slice(offset) + '\n' + lines.slice(result < 0 ? lines.length : result + 1).join('\n');
  return [...remaining.matchAll(RELATIVE_PARENT)].some(match => !isWithin(comparablePath(cwd + '/' + match[0]), repo));
}

function redactExecBlocks(text, matches, repo) {
  return execBlocks(text).flatMap(block => {
    const launchers = [];
    let outside = false;
    for (const [index, start] of block.commands.entries()) {
      const end = block.commands[index + 1] ?? block.end;
      const newline = text.indexOf('\n', start);
      const header = text.slice(start, newline < 0 ? end : newline);
      const commandStart = newline < 0 ? end : newline + 1;
      const commandAndOutput = text.slice(commandStart, end);
      const wrapper = commandAndOutput.match(SHELL_WRAPPER);
      if (wrapper) launchers.push({ start: commandStart + 1, end: commandStart + 1 + wrapper.groups.executable.length });
      const prefix = /^exec$|^command$/i.test(header) ? '' : header + '\n';
      outside ||= escapesRepo(prefix + commandAndOutput, repo);
    }
    const contained = matches.filter(match => match.start < block.end && match.end > block.start);
    // The CLI's launcher is separate from the command and its output.
    if (outside || contained.some(match => match.type === 'path'
      && !launchers.some(launcher => launcher.start <= match.start && launcher.end >= match.end))) {
      return [{ ...block, type: 'block' }];
    }
    if (contained.some(match => match.type === 'deny')) return [{ ...block, type: 'deny' }];
    return [];
  });
}

const AGY_COMMAND = /^(?:cmd|command(?:_line)?)$/i;
const AGY_CWD = /^(?:cwd|working_?(?:dir|directory))$/i;
const AGY_PATH = /(?:^|_|-)(?:paths?|files?|directories|directory|dir)$|(?:Paths?|Files?|Directories|Directory|Dir)$/;

function agyBlockEscapesRepo(line, repo) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return false;
  }
  const pending = [{ event, cwd: repo }];
  const strings = [];
  let toolCall = false;
  while (pending.length) {
    let { event, cwd } = pending.pop();
    if (typeof event === 'string') {
      strings.push(event);
      continue;
    }
    if (event === null || typeof event !== 'object') continue;
    const fields = Object.entries(event);
    const workingDir = fields.find(([key, value]) => AGY_CWD.test(key) && typeof value === 'string');
    if (workingDir) {
      toolCall = true;
      cwd = agyPath(workingDir[1], cwd);
      if (!cwd || !isWithin(cwd, repo)) return true;
    }
    for (const [key, value] of fields) {
      if (AGY_PATH.test(key.toLowerCase()) || AGY_PATH.test(key)) {
        toolCall = true;
        const values = Array.isArray(value) ? value : [value];
        if (values.some(file => {
          if (typeof file !== 'string') return false;
          const target = agyPath(file, cwd);
          return !target || !isWithin(target, repo);
        })) return true;
      }
      if (AGY_COMMAND.test(key)) {
        toolCall = true;
        if (typeof value === 'string' && escapesRepo(value, repo, cwd)) return true;
      }
      pending.push({ event: value, cwd });
    }
  }
  // Inspect decoded strings too, including escaped paths in command output.
  return toolCall && strings.some(value => value.split(/\r?\n/).some(line => pathRanges(line, repo).length));
}

function agyPath(value, cwd) {
  const file = value.trim();
  if (/^(?:~|%|\$|\\(?!\\)|[a-z]:(?![/\\]))/i.test(file)) return null;
  const absolute = file.replace(/^file:\/\/(?:\/(?=[a-z]:)|localhost(?=\/))?/i, '');
  return comparablePath(/^(?:[a-z]:)?[\\/]/i.test(absolute) ? absolute : cwd + '/' + absolute);
}

function logRedactions(text, matches, repo, name) {
  const agy = AGY_LOG.test(name);
  const blocks = LOG.test(name) || agy ? redactExecBlocks(text, matches, repo) : [];
  if (agy) {
    for (const match of text.matchAll(/^[^\n]+/gm)) {
      const start = match.index;
      const end = start + match[0].length;
      if (agyBlockEscapesRepo(match[0], repo)) blocks.push({ start, end, type: 'block' });
    }
  }
  return blocks;
}

function sanitize(text, rules, name = '') {
  text = normalizeText(text);
  const matches = findRanges(text, rules);
  matches.push(...logRedactions(text, matches, rules.repo, name));
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const match of matches) {
    const previous = merged.at(-1);
    if (previous && match.start < previous.end) {
      previous.end = Math.max(previous.end, match.end);
    } else {
      merged.push({ ...match });
    }
  }
  let result = '';
  let offset = 0;
  for (const { start, end, type } of merged) {
    result += text.slice(offset, start) + REDACTED[type];
    offset = end;
  }
  return result + text.slice(offset);
}

function* entries(dir, prefix = '', skip = () => false) {
  const names = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const entry of names) {
    const relative = prefix + entry.name;
    const file = path.join(dir, entry.name);
    if (skip(relative, entry)) continue;
    yield { entry, file, relative };
    if (entry.isDirectory()) yield* entries(file, relative + '/', skip);
  }
}

function safeLabel(label, rules) {
  return /[\x00-\x1f\x7f]/.test(label) || findRanges(label, rules).length ? '[имя скрыто]' : label;
}

function textProblems(text, label, rules, firstLine = 1, name = '') {
  const problems = new Set();
  const starts = [...text.matchAll(/^/gm)].map(match => match.index);
  const matches = findRanges(text, rules);
  for (const block of logRedactions(text, matches, rules.repo, name)) {
    if (block.type === 'block') matches.push({ ...block, type: 'path' });
  }
  let line = 0;
  for (const { start, type } of matches.sort((a, b) => a.start - b.start)) {
    while (starts[line + 1] <= start) line++;
    problems.add(`${label}:${firstLine + line}: ${REASONS[type]}`);
  }
  return problems;
}

function verify(dir, rules) {
  const problems = [];
  for (const { entry, file, relative } of entries(dir)) {
    const label = safeLabel(relative, rules);
    if (label !== relative) problems.push(`${label}:1: закрытые данные в имени файла или папки`);
    if (entry.isDirectory()) continue;
    const text = entry.isFile() ? decodeText(file) : null;
    if (text === null) {
      problems.push(`${label}:1: файл не является обычным текстом`);
      continue;
    }
    problems.push(...textProblems(text, label, rules, 1, relative));
  }
  return problems;
}

function timestamp(value) {
  if (typeof value !== 'string' || value.match(ISO)?.[0] !== value) return NaN;
  return Date.parse(value);
}

function runIdentity(relative) {
  const name = path.basename(relative);
  const match = name.match(/^(task-[a-z]*\d+|final)(?=$|[-.])/i);
  const round = name.match(/-(?:round|fix)[-_]?(\d+)(?=[-.])/i);
  return {
    task: match?.[1] ?? name.replace(LOG, ''),
    round: round ? Number(round[1]) : /-fix(?=[-.])/i.test(name) ? 1 : 0,
  };
}

function codexStats(files) {
  return files.filter(file => LOG.test(file.relative) && !AGY_LOG.test(file.relative)).map(log => {
    const { task, round } = runIdentity(log.relative);
    const related = files.filter(file => {
      const run = runIdentity(file.relative);
      return path.dirname(file.relative) === path.dirname(log.relative)
        && run.task === task && run.round === round;
    });
    const final = related.find(file => /-final\.txt$/i.test(file.relative));
    const lines = log.text.split('\n');
    const user = lines.indexOf('user');
    const header = lines.slice(0, user < 0 ? 24 : Math.min(user, 24)).join('\n');
    const times = lines.flatMap(line => {
      const prefix = line.match(new RegExp(`^(?:\\[|\\s*\\{\\s*"timestamp"\\s*:\\s*")?(${ISO.source})`, 'i'));
      const time = timestamp(prefix?.[1]);
      return Number.isFinite(time) ? [time] : [];
    });
    const mtimes = related.map(file => file.mtime);
    const tokenLine = [...log.text.matchAll(/^tokens used[ \t]*:?[ \t]*(?:\n[ \t]*)?([\d, \u00a0\u202f]+)$/gim)].at(-1)?.[1];
    const finalLines = final?.text.split('\n').map(line => line.trim()).filter(Boolean) || [];
    const publishedLines = log.publishedText.split('\n');
    const finalRole = Math.max(publishedLines.lastIndexOf('codex'), publishedLines.lastIndexOf('assistant'));
    const lastReply = finalRole < 0 ? [] : publishedLines.slice(finalRole + 1).map(line => line.trim()).filter(Boolean);
    const statusLine = finalLines.find(line => STATUS.test(line))
      ?? lastReply.find(line => STATUS.test(line)) ?? finalLines[0] ?? null;
    return {
      task,
      round,
      model: header.match(/^model:\s*([^\n]+)/im)?.[1].trim() ?? null,
      reasoningEffort: header.match(/^reasoning effort:\s*([^\n]+)/im)?.[1].trim() ?? null,
      cliVersion: header.match(/^OpenAI Codex\s+([^\s]+)/im)?.[1] ?? null,
      tokensUsed: tokenLine ? Number(tokenLine.replace(/\D/g, '')) : null,
      wallTimeMs: times.length > 1 ? Math.max(0, times.at(-1) - times[0]) : Math.round(Math.max(...mtimes) - Math.min(...mtimes)),
      wallTimeSource: times.length > 1 ? 'log' : 'mtime',
      finalStatus: statusLine,
    };
  });
}

function readJsonl(file, label) {
  return requiredText(file, label).split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    try {
      const row = JSON.parse(line);
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
      return [row];
    } catch {
      throw new Error(`${label}:${index + 1}: некорректная запись JSONL`);
    }
  });
}

function assistantRows(rows) {
  return rows.filter(row => row.type === 'assistant' && row.message && row.message.role !== 'user');
}

function blockList(row) {
  const content = row.message?.content;
  return Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [];
}

function modelName(value) {
  return typeof value === 'string' && /^[a-z\d][a-z\d._:-]{0,127}$/i.test(value) ? value : null;
}

function tokenTotals() {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function addTokens(total, part) {
  for (const field of Object.keys(USAGE_FIELDS)) total[field] += part[field];
  return total;
}

function turnsByModel(rows) {
  const turns = new Map();
  for (const row of assistantRows(rows)) {
    const message = row.message || {};
    const id = message.id ?? row.uuid ?? Symbol();
    const turn = turns.get(id) || { model: null, tokens: tokenTotals() };
    turn.model = modelName(message.model) ?? turn.model;
    for (const [field, key] of Object.entries(USAGE_FIELDS)) {
      const usage = message.usage?.[key];
      if (Number.isSafeInteger(usage) && usage >= 0) turn.tokens[field] = usage;
    }
    turns.set(id, turn);
  }
  const models = new Map();
  for (const { model, tokens } of turns.values()) {
    if (!models.has(model)) models.set(model, { model, assistantTurns: 0, tokens: tokenTotals() });
    const summary = models.get(model);
    summary.assistantTurns++;
    addTokens(summary.tokens, tokens);
  }
  return [...models.values()];
}

function timeSpan(rows) {
  let first = Infinity;
  let last = -Infinity;
  for (const row of rows) {
    const time = timestamp(row.timestamp);
    if (Number.isFinite(time)) {
      first = Math.min(first, time);
      last = Math.max(last, time);
    }
  }
  return first === Infinity ? null : { first, last };
}

function sessionStats(files, inWindow) {
  const sessions = files.map(file => {
    const rows = readJsonl(file, 'Сессия Claude').filter(row => inWindow(timestamp(row.timestamp)));
    const span = timeSpan(rows);
    const models = turnsByModel(rows);
    return {
      firstTimestamp: span ? new Date(span.first).toISOString() : null,
      lastTimestamp: span ? new Date(span.last).toISOString() : null,
      assistantTurns: models.reduce((total, model) => total + model.assistantTurns, 0),
      models,
    };
  });
  return sessions;
}

function readAgents(dir, inWindow) {
  const agents = [];
  const files = fs.readdirSync(dir, { withFileTypes: true });
  const names = new Set(files.filter(file => file.isFile()).map(file => file.name));
  for (const name of [...names].sort()) {
    if (!/^agent-.+\.jsonl$/i.test(name)) continue;
    const rows = readJsonl(path.join(dir, name), 'Субагент Claude');
    const span = timeSpan(rows);
    if (!span || !inWindow(span.first) || !inWindow(span.last)) continue;
    const metaName = name.replace(/\.jsonl$/i, '.meta.json');
    let meta = {};
    if (names.has(metaName)) {
      try {
        meta = JSON.parse(requiredText(path.join(dir, metaName), 'Метаданные субагента')) || {};
      } catch {
        throw new Error('Метаданные субагента: некорректный JSON');
      }
    }
    const messages = assistantRows(rows);
    const products = messages.flatMap(blockList);
    const calls = products.filter(block => block?.type === 'tool_use' || block?.type === 'server_tool_use');
    const handback = calls.findLast(call => /(?:^|__)SubagentHandback$/i.test(call.name));
    const finalText = products.findLast(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim())?.text;
    const report = handback
      ? (typeof handback.input === 'string' ? handback.input : JSON.stringify(handback.input ?? null, null, 2))
      : finalText;
    const models = turnsByModel(rows);
    const tokens = models.reduce((total, summary) => addTokens(total, summary.tokens), tokenTotals());
    const usageModel = models.map(summary => summary.model).filter(Boolean).join(', ');
    const lastEffort = messages.findLast(row => typeof (row.message?.effort ?? row.effort) === 'string');
    const effort = meta.effort ?? meta.reasoningEffort ?? lastEffort?.message?.effort ?? lastEffort?.effort;
    agents.push({
      description: typeof meta.description === 'string' ? meta.description : 'Субагент Claude',
      model: usageModel || modelName(meta.model),
      effort: typeof effort === 'string' ? effort : null,
      tokens,
      toolCalls: new Set(calls.map(call => call.id ?? Symbol())).size,
      durationMs: span.last - span.first,
      first: span.first,
      report: report ?? null,
    });
  }
  return agents.sort((a, b) => a.first - b.first);
}

function sum(models) {
  return models.reduce((total, model) => addTokens(total, model.tokens), tokenTotals());
}

function tokenCells(tokens) {
  return [tokens.input, tokens.cacheRead, tokens.cacheWrite, tokens.output];
}

function markdownTable(columns, rows) {
  const cell = value => String(value ?? '—').replace(/[\r\n]+/g, ' ').replace(/\|/g, '&#124;');
  const line = row => `| ${row.map(cell).join(' | ')} |`;
  return [line(columns), line(columns.map(() => '---')), ...rows.map(line)].join('\n');
}

function statsMarkdown(codex, agents, sessions) {
  const codexRows = codex.map(run => [
    run.task, run.round, run.model, run.reasoningEffort, run.cliVersion, run.tokensUsed,
    run.wallTimeMs, run.wallTimeSource === 'log' ? 'лог' : 'время файлов', run.finalStatus,
  ]);
  codexRows.push(['**Итого**', null, null, null, null, codex.reduce((n, run) => n + (run.tokensUsed ?? 0), 0),
    codex.reduce((n, run) => n + run.wallTimeMs, 0), null, null]);
  const agentRows = agents.map(agent => [
    agent.description, agent.model, agent.effort, ...tokenCells(agent.tokens), agent.toolCalls, agent.durationMs,
  ]);
  agentRows.push(['**Итого**', null, null, ...tokenCells(sum(agents)),
    agents.reduce((n, agent) => n + agent.toolCalls, 0), agents.reduce((n, agent) => n + agent.durationMs, 0)]);
  const sessionRows = sessions.flatMap((session, index) => {
    const rows = session.models.map(model => [
      index + 1, model.model, ...tokenCells(model.tokens), model.assistantTurns, null, null,
    ]);
    rows.push([index + 1, '**Итого по сессии**', ...tokenCells(sum(session.models)), session.assistantTurns,
      session.firstTimestamp, session.lastTimestamp]);
    return rows;
  });
  sessionRows.push([null, '**Итого**', ...tokenCells(sum(sessions.flatMap(session => session.models))),
    sessions.reduce((n, session) => n + session.assistantTurns, 0), null, null]);
  const tokens = ['Вход', 'Чтение кеша', 'Запись кеша', 'Выход'];
  return [
    '# Статистика разработки',
    '## Codex',
    markdownTable(['Задача', 'Раунд', 'Модель', 'Усилие', 'Версия CLI', 'Токены', 'Время, мс',
      'Источник времени', 'Итоговый статус'], codexRows),
    '## Субагенты Claude',
    markdownTable(['Описание', 'Модель', 'Усилие', ...tokens, 'Вызовы инструментов', 'Время, мс'], agentRows),
    '## Основные сессии Claude',
    markdownTable(['Сессия', 'Модель', ...tokens, 'Ходы ассистента', 'Первое событие', 'Последнее событие'], sessionRows),
  ].join('\n\n') + '\n';
}

function agentMarkdown(agent) {
  const [input, cacheRead, cacheWrite, output] = tokenCells(agent.tokens);
  return [
    '# Отчёт субагента Claude',
    '',
    `- Описание: ${agent.description}`,
    `- Модель: ${agent.model ?? '—'}`,
    `- Усилие: ${agent.effort ?? '—'}`,
    `- Токены (вход / чтение кеша / запись кеша / выход): ${input} / ${cacheRead} / ${cacheWrite} / ${output}`,
    `- Вызовы инструментов: ${agent.toolCalls}`,
    `- Длительность, мс: ${agent.durationMs}`,
    '',
    '## Итоговый отчёт',
    '',
    agent.report ?? '—',
    '',
  ].join('\n');
}

function slug(description, rules) {
  const clean = sanitize(description, rules);
  if (clean !== normalizeText(description)) return 'agent';
  return clean.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'agent';
}

function projectedRealPath(file) {
  try {
    return fs.realpathSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(file);
    if (parent === file) throw error;
    return path.join(projectedRealPath(parent), path.basename(file));
  }
}

function privatePart(value, directory) {
  const segments = value.split(/[\\/]+/);
  const name = segments.at(-1);
  // Any name containing "private" as a word part (private-x, my_private_notes, Private Notes.md) is skipped.
  return /(?:^|[^a-z])private(?:[^a-z]|$)/i.test(name)
    || segments.slice(0, directory ? undefined : -1).some(segment => /^private$/i.test(segment));
}

function servicePrivatePlan(value) {
  return /(?:^|[\\/])\.superpowers[\\/]private(?:[\\/]|$)/i.test(value);
}

function collect(options, rules, inWindow) {
  const plan = path.resolve(options.plan);
  if (servicePrivatePlan(plan) || servicePrivatePlan(fs.realpathSync(plan))) {
    throw new Error('План находится в закрытой служебной папке');
  }
  const skipPrivate = (name, entry) => {
    if (!privatePart(name, entry.isDirectory())) return false;
    process.stderr.write('[имя скрыто]:1: пропущен личный файл или папка\n');
    return true;
  };
  const publicInput = (input, directory) => {
    if (!input) return false;
    if (!privatePart(path.resolve(input), directory) && !privatePart(fs.realpathSync(input), directory)) return true;
    process.stderr.write('[имя скрыто]:1: пропущен личный файл или папка\n');
    return false;
  };
  const output = path.resolve(options.out);
  const destination = comparablePath(projectedRealPath(output));
  for (const source of [options.plan, options.subagents, options.denylist, ...options.session].filter(Boolean)) {
    const input = comparablePath(fs.realpathSync(source));
    if (isWithin(destination, input) || isWithin(input, destination)) {
      throw new Error('Папка публикации пересекается с источниками');
    }
  }
  const existing = fs.lstatSync(output, { throwIfNoEntry: false });
  if (existing && (!existing.isDirectory() || fs.readdirSync(output).length)) {
    throw new Error('Папка публикации должна быть новой или пустой');
  }
  const privateInputs = new Set([options.denylist, ...options.session].map(file => comparablePath(fs.realpathSync(file))));
  const files = [];
  for (const { entry, file, relative } of publicInput(plan, true) ? entries(plan, '', skipPrivate) : []) {
    if (!entry.isFile() || !PUBLIC_EXTENSIONS.has(path.extname(relative).toLowerCase())) continue;
    if (privateInputs.has(comparablePath(fs.realpathSync(file)))) continue;
    const content = decodeText(file);
    if (content !== null) files.push({ relative, text: content, mtime: fs.statSync(file).mtimeMs });
  }
  for (const file of files) file.publishedText = sanitize(file.text, rules, file.relative);
  const codex = codexStats(files);
  const agents = publicInput(options.subagents, true) ? readAgents(options.subagents, inWindow) : [];
  const sessions = sessionStats(options.session.filter(file => publicInput(file, false)), inWindow);
  const outputFiles = new Map();
  for (const file of files) {
    outputFiles.set(`codex/${file.relative}`, file.publishedText);
  }
  agents.forEach((agent, index) => {
    const number = String(index + 1).padStart(2, '0');
    outputFiles.set(`claude/${number}-${slug(agent.description, rules)}.md`, sanitize(agentMarkdown(agent), rules));
  });
  const stats = {
    codex,
    claude: {
      subagents: agents.map(({ first, report, ...publicStats }) => publicStats),
      sessions,
    },
  };
  const cleanStats = JSON.parse(JSON.stringify(stats, (_key, value) =>
    typeof value === 'string' ? sanitize(value, rules) : value));
  const statsJson = JSON.stringify(cleanStats, null, 2);
  outputFiles.set('stats.json', `${statsJson}\n`);
  outputFiles.set('stats.md', sanitize(statsMarkdown(cleanStats.codex, cleanStats.claude.subagents, cleanStats.claude.sessions), rules));
  for (const relative of outputFiles.keys()) {
    if (findRanges(relative, rules).length) return ['[имя скрыто]:1: закрытые данные в имени файла или папки'];
  }
  const created = [];
  const mkdir = dir => {
    if (fs.existsSync(dir)) return;
    mkdir(path.dirname(dir));
    fs.mkdirSync(dir);
    created.push({ file: dir, directory: true });
  };
  let passed = false;
  try {
    mkdir(path.join(output, 'codex'));
    if (options.subagents) mkdir(path.join(output, 'claude'));
    for (const [relative, content] of outputFiles) {
      const file = path.join(output, relative);
      mkdir(path.dirname(file));
      const fd = fs.openSync(file, 'wx');
      created.push({ file, directory: false });
      try {
        fs.writeFileSync(fd, content, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
    }
    const problems = verify(output, rules);
    passed = problems.length === 0;
    return problems;
  } finally {
    if (!passed) {
      for (const { file, directory } of created.reverse()) {
        if (directory) {
          try {
            fs.rmdirSync(file);
          } catch (error) {
            if (error.code !== 'ENOTEMPTY') throw error;
          }
        } else {
          fs.unlinkSync(file);
        }
      }
    }
  }
}

const INJECTION_LINE = /^[ \t]*Contents of [^\n]*/im;
const SERVICE_FILE = /\bContents of [^\n]*\b(?:CLAUDE|MEMORY)\.md\b/i;
const GENERATED_MESSAGE = /^(?:Base directory for this skill:|(?:\w+ hook (?:success|failure|error|additional context)|Hook (?:output|error)):)/i;
// Only the paste envelope carries user text. All other markup is opaque.
const OWNER_MARKUP = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<(?:[!?]|\/?\s*[\p{L}\p{N}_:])(?:[^"'<>]|"[^"]*"|'[^']*')*>|<(?:[!?]|\/?\s*[\p{L}\p{N}_:])[\s\S]*$/gu;

function visibleText(text) {
  return normalizeText(text).split('\n').filter(line => !INJECTION_LINE.test(line)).join('\n').trim();
}

function ownerText(text) {
  text = normalizeText(text).replace(INVISIBLE, '');
  if (INJECTION_LINE.test(text) || SERVICE_FILE.test(text)) return REDACTED.insertion;
  if (GENERATED_MESSAGE.test(text.trimStart())) return '';
  const stack = [];
  let visible = '';
  let paste = '';
  let offset = 0;
  for (const match of text.matchAll(OWNER_MARKUP)) {
    const raw = match[0];
    const chunk = text.slice(offset, match.index);
    if (!stack.length) visible += chunk;
    else if (stack.length === 1 && stack[0] === 'pasted_content') paste += chunk;
    offset = match.index + raw.length;
    if (raw.startsWith('<!--') || raw.startsWith('<![CDATA[')) continue;
    const tag = /^<(?<close>\/)?\s*(?<name>[\p{L}\p{N}_:][\p{L}\p{N}_.:-]*)(?=[\s/>])/u.exec(raw)?.groups;
    if (!tag || !raw.endsWith('>')) return visible.trim();
    const name = tag.name.toLowerCase();
    if (tag.close) {
      if (!/^<\/[\p{L}\p{N}_.:-]+\s*>$/u.test(raw) || stack.at(-1) !== name) return visible.trim();
      stack.pop();
      if (!stack.length && name === 'pasted_content') {
        visible += paste;
        paste = '';
      }
    } else if (!/\/\s*>$/.test(raw)) {
      stack.push(name);
    }
  }
  if (!stack.length) visible += text.slice(offset);
  return GENERATED_MESSAGE.test(visible.trimStart()) ? '' : visible.trim();
}

function toolPath(value, repo) {
  if (typeof value !== 'string' || !value || /[\r\n\x00]/.test(value)) return REDACTED.path;
  const portable = value.replace(/\\+/g, '/');
  if (/^(?:~|%|\$|[a-z]:(?!\/))/i.test(portable)) return REDACTED.path;
  const absolute = /^(?:[a-z]:)?\//i.test(portable) ? portable : repo + '/' + portable;
  const candidate = comparablePath(absolute);
  if (!isWithin(candidate, repo)) return REDACTED.path;
  const relative = comparablePath(absolute, true).slice(repo.length).replace(/^\//, '');
  return relative || '.';
}

function toolSummary(block, repo) {
  const { name, input = {} } = block;
  if (!modelName(name)) return '';
  const details = [];
  if (/^(?:Bash|PowerShell|Agent|Task)$/i.test(name) && typeof input?.description === 'string') {
    details.push(visibleText(input.description));
  }
  if (/^(?:Agent|Task)$/i.test(name)) {
    if (modelName(input?.model)) details.push('модель ' + input.model);
    if (modelName(input?.effort)) details.push('усилие ' + input.effort);
  }
  if (name === 'Skill' && modelName(input?.skill)) details.push(input.skill);
  if (/^(?:Edit|Write|Read)$/.test(name)) details.push(toolPath(input?.file_path ?? input?.path, repo));
  if (/^mcp__.*(?:browser|chrome|playwright|puppeteer)/i.test(name) && typeof input?.url === 'string') {
    try {
      const url = new URL(input.url);
      if (url.protocol === 'https:' || url.protocol === 'http:') details.push(url.host);
    } catch {
      // Only parsed browser hosts may be published.
    }
  }
  return [name, ...details.filter(Boolean)].join(' — ').replace(/\s+/g, ' ');
}

// Claude Code's context-compaction summary is service text, never the owner's own words.
const COMPACTION_SUMMARY = /^\s*This session is being continued from a previous conversation/;

function timeline(options, rules, inWindow) {
  const format = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const lines = ['# Ход работы Claude', ''];
  const calls = new Set();
  for (const row of readJsonl(options.session, 'Сессия Claude')) {
    const time = timestamp(row.timestamp);
    if (!inWindow(time) || row.isSidechain || row.isMeta || row.isSynthetic) continue;
    const role = row.message?.role ?? row.type;
    const owner = row.type === 'user' && role === 'user';
    const assistant = row.type === 'assistant' && role === 'assistant';
    if ((!owner && !assistant) || row.toolUseResult != null) continue;
    const blocks = blockList(row);
    if (owner && blocks.some(block => block?.type === 'tool_result')) continue;
    if (owner) {
      const raw = blocks.filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text).join('\n');
      if (COMPACTION_SUMMARY.test(raw)) {
        lines.push(format.format(time) + ' — сжатие контекста —', '');
        continue;
      }
      const content = ownerText(raw);
      if (content) lines.push(format.format(time) + ' **Владелец:** ' + content, '');
      continue;
    }
    for (const block of blocks) {
      let label;
      let content;
      if (block?.type === 'text' && typeof block.text === 'string') {
        label = 'Claude';
        content = visibleText(block.text);
      } else if (assistant && (block?.type === 'tool_use' || block?.type === 'server_tool_use')) {
        if (block.id && calls.has(block.id)) continue;
        if (block.id) calls.add(block.id);
        label = 'Действие';
        content = toolSummary(block, rules.repo);
      }
      if (content) lines.push(format.format(time) + ' **' + label + ':** ' + content, '');
    }
  }
  const rendered = sanitize(lines.join('\n'), rules);
  const label = safeLabel(path.basename(options.out), rules);
  const problems = [...textProblems(rendered, label, rules)];
  if (label !== path.basename(options.out)) problems.push(label + ':1: закрытые данные в имени файла');
  if (problems.length) return problems;
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, rendered, { encoding: 'utf8', flag: 'wx' });
  return [];
}

function gitCommand(repo, args, encoding) {
  const result = spawnSync('git', ['--no-replace-objects', '-C', repo, ...args], {
    encoding, maxBuffer: 128 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error('Не удалось выполнить проверку Git (' + args[0] + ')');
  return result.stdout;
}

function git(repo, ...args) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(gitCommand(repo, args));
}

const BINARY_ALLOWLIST = 'docs/experiment/tools/publish-binary-allowlist.txt';
const PRIVATE_TRACKED = /deny-?list|secret/i;
const BINARY_REASON = 'двоичный файл или PDF отсутствует в списке разрешённых';

function binaryAllowlist(repo, realRepo) {
  const file = path.join(repo, BINARY_ALLOWLIST);
  const parent = projectedRealPath(path.dirname(file));
  if (!isWithin(comparablePath(parent), comparablePath(realRepo))) {
    throw new Error('Список разрешённых двоичных файлов находится вне проекта');
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return new Set();
  if (!stat.isFile()) throw new Error('Список разрешённых двоичных файлов должен быть обычным файлом');
  const names = requiredText(file, 'Список разрешённых двоичных файлов').split('\n')
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (names.some(name => /[\\:\x00-\x1f*?[\]]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..'))) {
    throw new Error('В списке разрешённых двоичных файлов нужны точные относительные пути');
  }
  return new Set(names);
}

function scan(options, repo, rules) {
  const tracked = new Set(git(repo, 'ls-files', '-z', '--cached').split('\0').filter(Boolean));
  const privatePaths = [path.resolve(options.denylist), fs.realpathSync(options.denylist)].map(comparablePath);
  const realRepo = fs.realpathSync(repo);
  const allowedBinaries = binaryAllowlist(repo, realRepo);
  const problems = new Set();
  const record = lines => { for (const line of lines) problems.add(line); };
  const trackedName = (name, label) => {
    if (PRIVATE_TRACKED.test(name)) problems.add(label + ':1: имя отслеживаемого файла содержит denylist, deny-list или secret');
    if ([repo, realRepo].some(root => privatePaths.includes(comparablePath(path.join(root, name))))) {
      problems.add('[имя скрыто]:1: список исключений отслеживается Git');
    }
  };
  const checkName = (name, prefix = '') => {
    const label = safeLabel(name, rules);
    if (label !== name) problems.add(prefix + label + ':1: закрытые данные в имени файла');
    return prefix + label;
  };
  const checkContent = (name, label, content, symbolic = false) => {
    if ((content === null || /\.pdf$/i.test(name)) && !allowedBinaries.has(name)) {
      problems.add(label + ':1: ' + BINARY_REASON);
    }
    if (content === null) return;
    if (symbolic && escapesRepo(content, comparablePath(realRepo))) problems.add(label + ':1: ' + REASONS.path);
    record(textProblems(content, label, rules, 1, name));
  };
  for (const name of tracked) trackedName(name, checkName(name));

  // Inspect both blobs as bytes. A textual diff can omit binary and mixed-encoding content.
  const deltaFlags = ['--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv'];
  const checkDelta = (delta, commit) => {
    const fields = delta.split('\0');
    if (fields.pop() !== '' || fields.length % 2 !== 0) throw new Error('Некорректный список изменений Git');
    for (let index = 0; index < fields.length; index += 2) {
      const match = /^:(\d{6}) (\d{6}) ([\da-f]{40,64}) ([\da-f]{40,64}) [A-Z]$/.exec(fields[index]);
      if (!match) throw new Error('Некорректная запись об изменении Git');
      const [, oldMode, newMode, before, after] = match;
      const name = fields[index + 1];
      const label = checkName(name, commit ? commit + ':' : '');
      trackedName(name, label);
      for (const [mode, oid] of [[oldMode, before], [newMode, after]]) {
        if (mode === '000000') continue;
        const content = mode === '160000' ? null : decodeBytes(gitCommand(repo, ['cat-file', 'blob', oid]));
        checkContent(name, label, content, mode === '120000');
      }
    }
  };
  if (options.range !== undefined) {
    if (!/^[^\s.:-][^\s:]*\.\.(?!\.)[^\s.:-][^\s:]*$/.test(options.range) || options.range.split('..').length !== 2) {
      throw new Error('Укажите диапазон Git в форме <a>..<b>');
    }
    for (const line of git(repo, 'rev-list', '--parents', options.range, '--').trim().split('\n').filter(Boolean)) {
      const [commit, parent] = line.split(' ');
      const metadata = git(repo, 'show', '-s', '--no-notes', '--no-show-signature',
        '--format=%an%n%ae%n%cn%n%ce%n%B', commit, '--');
      record(textProblems(normalizeText(metadata), commit + ':[коммит]', rules));
      const revisions = parent ? [parent, commit] : ['--root', commit];
      checkDelta(git(repo, 'diff-tree', '-r', '--no-commit-id', ...deltaFlags, ...revisions, '--'), commit);
    }
    const tags = git(repo, 'for-each-ref', '--format=%(objecttype) %(objectname) %(refname)', 'refs/tags');
    for (const line of tags.trimEnd().split('\n').filter(Boolean)) {
      const [type, oid, ref] = line.split(' ');
      if (type !== 'tag') continue;
      const label = oid + ':' + checkName(ref);
      const content = decodeBytes(gitCommand(repo, ['cat-file', 'tag', oid]));
      if (content === null) problems.add(label + ':1: некорректный текст аннотированного тега');
      else record(textProblems(content, label, rules));
    }
  }
  if (options.staged) checkDelta(git(repo, 'diff', '--cached', ...deltaFlags, '--'), '');
  if (options.tree) {
    const others = git(repo, 'ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean);
    for (const name of new Set([...tracked, ...others])) {
      const label = checkName(name);
      const file = path.join(repo, name);
      if (!isWithin(comparablePath(projectedRealPath(path.dirname(file))), comparablePath(realRepo))) {
        problems.add(label + ':1: ' + REASONS.path);
        continue;
      }
      const entry = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!entry) continue;
      // Check link contents without opening the target.
      const content = entry.isSymbolicLink() ? normalizeText(fs.readlinkSync(file)) : entry.isFile() ? decodeText(file) : null;
      checkContent(name, label, content, entry.isSymbolicLink());
    }
  }
  return [...problems];
}

const HOOK_MARKER = '# publish-run managed pre-push';

function shellQuote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function hookScript(denylist, chain) {
  return [
    '#!' + ['', 'bin', 'sh'].join('/'),
    HOOK_MARKER,
    'set -eu',
    'root=$(git rev-parse --show-toplevel)',
    'tool="$root/docs/experiment/tools/publish-run.js"',
    'terms=' + shellQuote(denylist),
    'refs=$(cat)',
    'scanned=0',
    'while read -r local_ref local_oid remote_ref remote_oid; do',
    '  [ -n "$local_ref" ] || continue',
    '  case "$local_oid" in *[!0]*) ;; *) continue ;; esac',
    '  base=$remote_oid',
    '  case "$remote_oid" in',
    '    *[!0]*) ;;',
    '    *)',
    '      default=$(git ls-remote -- "$2" HEAD)',
    '      default=$(printf \'%s\\n\' "$default" | awk \'$2 == "HEAD" {print $1}\')',
    '      if [ -z "$default" ]; then',
    '        echo "Не удалось определить ветку по умолчанию удалённого репозитория." >&2',
    '        exit 1',
    '      fi',
    '      base=$(git merge-base "$local_oid" "$default") || exit 1',
    '      ;;',
    '  esac',
    '  node "$tool" scan --denylist "$terms" --repo "$root" --range "$base..$local_oid" --tree || exit 1',
    '  scanned=1',
    'done <<PUBLISH_RUN_REFS',
    '$refs',
    'PUBLISH_RUN_REFS',
    'if [ "$scanned" = 0 ]; then',
    '  node "$tool" scan --denylist "$terms" --repo "$root" --tree || exit 1',
    'fi',
    ...(chain ? [
      'previous=$(git rev-parse --path-format=absolute --git-path hooks/pre-push.publish-run-original)',
      'printf \'%s\\n\' "$refs" | "$previous" "$@"',
    ] : []),
    '',
  ].join('\n');
}

function installHook(repo, denylist) {
  const hook = git(repo, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks/pre-push').trimEnd();
  const gitDir = git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir').trimEnd();
  if (!isWithin(comparablePath(projectedRealPath(path.dirname(hook))), comparablePath(fs.realpathSync(gitDir)))) {
    throw new Error('Путь активного pre-push находится вне локальной папки Git');
  }
  const previous = hook + '.publish-run-original';
  const current = fs.lstatSync(hook, { throwIfNoEntry: false });
  if (current && !current.isFile() && !current.isSymbolicLink()) throw new Error('Неподдерживаемый тип существующего pre-push');
  const managed = current?.isFile() && fs.readFileSync(hook, 'utf8').split(/\r?\n/, 3)[1] === HOOK_MARKER;
  const backup = fs.lstatSync(previous, { throwIfNoEntry: false });
  if (backup && (!managed || (!backup.isFile() && !backup.isSymbolicLink()))) {
    throw new Error('Имя копии существующего pre-push уже занято');
  }
  const chain = Boolean(backup || (current && !managed));
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  const temporary = fs.mkdtempSync(path.join(path.dirname(hook), '.publish-run-'));
  const staged = path.join(temporary, 'pre-push');
  let copied = false;
  let moved = false;
  try {
    fs.writeFileSync(staged, hookScript(fs.realpathSync(denylist), chain), { mode: 0o755 });
    if (current && !managed) {
      if (current.isSymbolicLink()) {
        fs.renameSync(hook, previous);
        moved = true;
      } else {
        fs.copyFileSync(hook, previous, fs.constants.COPYFILE_EXCL);
        copied = true;
        fs.chmodSync(previous, current.mode | 0o100);
      }
    }
    fs.renameSync(staged, hook);
  } catch (error) {
    if (copied) fs.unlinkSync(previous);
    if (moved) fs.renameSync(previous, hook);
    throw error;
  } finally {
    if (fs.existsSync(staged)) fs.unlinkSync(staged);
    fs.rmdirSync(temporary);
  }
  return [];
}

function main(argv) {
  const [action, ...args] = argv;
  if (!['collect', 'verify', 'timeline', 'scan', 'install-hook'].includes(action)) {
    throw new Error('Ожидается команда collect, verify, timeline, scan или install-hook');
  }
  const options = { denylist: { type: 'string' }, repo: { type: 'string' } };
  if (action === 'collect') {
    Object.assign(options, {
      plan: { type: 'string' },
      out: { type: 'string' },
      subagents: { type: 'string' },
      since: { type: 'string' },
      until: { type: 'string' },
      session: { type: 'string', multiple: true, default: [] },
    });
  } else if (action === 'timeline') {
    for (const name of ['session', 'since', 'until', 'out']) options[name] = { type: 'string' };
  } else if (action === 'scan') {
    Object.assign(options, { range: { type: 'string' }, staged: { type: 'boolean' }, tree: { type: 'boolean' } });
  }
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: action === 'verify' });
  } catch {
    throw new Error('Некорректные аргументы команды');
  }
  const { values, positionals } = parsed;
  if (!values.denylist) throw new Error('Укажите --denylist');
  if (action === 'verify' && positionals.length !== 1) throw new Error('Укажите папку для проверки');
  let repo = values.repo
    ? (/^(?:[a-z]:[/\\]|\/|\\\\)/i.test(values.repo) ? values.repo : path.resolve(values.repo))
    : path.resolve(__dirname, '../../..');
  const rules = buildRules(requiredText(values.denylist, 'Список исключений'), repo);
  if (action === 'scan' || action === 'install-hook') {
    repo = git(repo, 'rev-parse', '--show-toplevel').trimEnd();
    rules.repo = comparablePath(repo);
  }
  if (action === 'verify') return verify(path.resolve(positionals[0]), rules);
  if (action === 'scan') return scan({ ...values, tree: values.tree || (!values.range && !values.staged) }, repo, rules);
  if (action === 'install-hook') return installHook(repo, values.denylist);
  if (action === 'timeline' && (!values.session || !values.since || !values.until || !values.out)) {
    throw new Error('Для timeline нужны --session, --since, --until и --out');
  }
  if (action === 'collect' && (!values.plan || !values.out)) throw new Error('Укажите --plan и --out');
  if (values.subagents && (!values.since || !values.until)) throw new Error('Для --subagents нужны --since и --until');
  const since = values.since === undefined ? -Infinity : timestamp(values.since);
  const until = values.until === undefined ? Infinity : timestamp(values.until);
  if (!(since <= until)) throw new Error('Укажите корректные границы ISO для --since и --until');
  const inWindow = time => Number.isFinite(time) && since <= time && time <= until;
  return action === 'timeline' ? timeline(values, rules, inWindow) : collect(values, rules, inWindow);
}

function cli() {
  try {
    const problems = main(process.argv.slice(2));
    if (problems.length) {
      process.stderr.write(`${problems.join('\n')}\n`);
      process.exitCode = 1;
    }
  } catch (error) {
    const message = error.code ? `Ошибка файловой операции (${error.code})` : error.message;
    process.stderr.write(`publish-run: ${message}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) cli();
module.exports = { hookScript };
