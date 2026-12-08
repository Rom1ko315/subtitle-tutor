'use strict';

const fs = require('node:fs');
const path = require('node:path');
const fixtures = require('./fixtures/live-regression.json');
const { withModel, translateOld, esc } = require('./translate-context.js');

const usage = 'Usage: node live-regression.js run <model-key> <out.json> [--prompts <old-prompts.js>] | table <a.json> [<b.json>]';

function words(text) {
  return text.normalize('NFC').toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? [];
}

function containsStem(tokens, stem) {
  const phrase = words(stem);
  return phrase.length > 0 && tokens.some((_, start) =>
    phrase.every((part, offset) => tokens[start + offset]?.startsWith(part)));
}

function scoreAnswer(answer, { must, mustNot }) {
  const tokens = words(answer ?? '');
  // An array within must allows equivalent translations of the same term.
  const missing = must.filter((stems) => ![stems].flat().some((stem) => containsStem(tokens, stem)));
  const forbidden = mustNot.filter((stem) => containsStem(tokens, stem));
  const empty = tokens.length === 0;
  return { pass: !empty && !missing.length && !forbidden.length, empty, missing, forbidden };
}

async function runCase(fixture, { config, lm, router, observer }, historical) {
  const { id, regression, input, criteria, sentenceNext } = fixture;
  const lineMode = !!input.lines;
  const legacyLines = lineMode && !!historical;
  const variant = legacyLines ? 'old-lines' : lineMode ? 'current-lines' : sentenceNext ? 'next-on' : 'next-off';
  // The old batch contained only numbered targets. The previous cached cue was dropped.
  const request = legacyLines ? { from: input.from, to: input.to, lines: input.lines } : input;
  const previousNext = config.translation.sentenceNext;
  if (!lineMode) config.translation.sentenceNext = sentenceNext;
  let capture;
  try {
    capture = await observer.measure(request, () => {
      if (legacyLines) return translateOld(lm, historical, request);
      return lineMode ? router.translateLines(request) : router.translateSentence(request);
    });
  } catch (error) {
    throw new Error(`${id}: ${error.message}`, { cause: error });
  } finally {
    config.translation.sentenceNext = previousNext;
  }
  if (capture.provider !== 'gemma' || !capture.attempts.some(({ responseModel, status }) => responseModel && status === 200)) {
    throw new Error(`${id}: no verified LM Studio completion`);
  }
  const answers = lineMode ? capture.result : [capture.result];
  const targets = (lineMode ? input.lines : [input.text]).map((source, i) => ({
    source, answer: answers[i] ?? '', criteria: criteria[i], ...scoreAnswer(answers[i], criteria[i]),
  }));
  return { id, regression, variant, pass: targets.every(({ pass }) => pass), targets, ...capture };
}

function verdict(result) {
  if (!result) return '—';
  if (result.pass) return `PASS (${result.variant})`;
  const failures = result.targets.flatMap(({ pass, empty, missing, forbidden }, i) => {
    if (pass) return [];
    const reasons = [
      ...(empty ? ['пустой ответ'] : []),
      ...missing.map((stems) => `нет ${[stems].flat().join('/')}`),
      ...forbidden.map((stem) => `лишнее «${stem}»`),
    ];
    return [`${i + 1}: ${reasons.join(', ')}`];
  });
  return `FAIL (${result.variant}) · ${failures.join(' · ')}`;
}

function table(runs) {
  const labels = runs.map(({ model, mode }) => `${model} · ${mode}`);
  const cases = runs.map((run) => new Map(run.cases.map((result) => [result.id, result])));
  const ids = new Set(cases.flatMap((entries) => [...entries.keys()]));
  const row = (cells) => `| ${cells.map(esc).join(' | ')} |`;
  return [
    row(['Случай', 'Обязателен на E4B', ...labels]),
    row(['---', '---', ...labels.map(() => '---')]),
    ...[...ids].map((id) => {
      const results = cases.map((entries) => entries.get(id));
      return row([id, results.find(Boolean).regression ? 'да' : 'нет', ...results.map(verdict)]);
    }),
  ].join('\n') + '\n';
}

async function run(model, outFile, promptsFile) {
  const historical = promptsFile ? require(path.resolve(promptsFile)).local : null;
  if (promptsFile && typeof historical?.translateLines !== 'function') {
    throw new Error('--prompts must export local.translateLines');
  }
  const summary = await withModel(model, async (environment) => {
    // Forced Next is a calibration control. The ordinary run checks the shipped mode.
    const active = historical ? fixtures : fixtures.filter(({ sentenceNext }) => sentenceNext !== true);
    const cases = [];
    for (const fixture of active) cases.push(await runCase(fixture, environment, historical));
    return { model, at: new Date().toISOString(), mode: historical ? 'calibration' : 'current', cases };
  });
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
  process.stdout.write(table([summary]));
  const passed = summary.cases.filter(({ pass }) => pass).length;
  console.log(`PASS ${passed}/${summary.cases.length}  FAIL ${summary.cases.length - passed}`);
  return passed === summary.cases.length ? 0 : 1;
}

async function main([command, first, second, flag, value, ...extra]) {
  if (command === 'run' && first && second && (!flag || (flag === '--prompts' && value && !extra.length))) {
    return run(first, second, value);
  }
  if (command === 'table' && first && !flag) {
    const runs = [first, second].filter(Boolean).map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
    process.stdout.write(table(runs));
    return 0;
  }
  throw new Error(usage);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { scoreAnswer, table };
