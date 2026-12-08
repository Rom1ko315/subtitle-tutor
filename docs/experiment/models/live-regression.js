'use strict';

const fs = require('node:fs');
const path = require('node:path');
const fixtures = require('./fixtures/live-regression.json');
const { withModel, translateOld, esc } = require('./translate-context.js');

const reviewFixtures = require('./fixtures/live-regression-review.json');

const conversationFixtures = require('./fixtures/live-regression-conversation.json');

const usage = 'Usage: node live-regression.js run <model-key> <out.json> [--prompts <old-prompts.js>] | table <a.json> [<b.json>]' +
  ' | review <model-key> <out.json> [--runs <n>] | conversation <model-key> <out.json> [--runs <n>]';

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

// ---------------------------------------------------------------- review (Task 9)

// Checks a review result (after the server's enforcement) against a fixture case's `expect`.
function checkReview(result, expect, { facts = [], forbiddenWords = [] } = {}) {
  const problems = [];
  const items = result.items ?? [];
  const recs = result.recommendations ?? [];
  if (items.length > expect.maxItems) problems.push(`пунктов ${items.length} > ${expect.maxItems}`);
  for (const id of expect.unclearMarks ?? []) {
    if (!items.some(({ mark_id: markId, kind }) => markId === id && kind === 'unclear')) problems.push(`метка ${id} не unclear`);
  }
  for (const id of expect.neverItems ?? []) {
    if (items.some(({ mark_id: markId }) => markId === id)) problems.push(`метка ${id} стала пунктом`);
  }
  if (recs.length !== expect.recommendations) problems.push(`рекомендаций ${recs.length}, нужно ${expect.recommendations}`);
  if (expect.reasonsFromFacts) {
    for (const { reason } of recs) if (reason && !facts.includes(reason)) problems.push(`причина не из фактов: «${reason}»`);
  }
  if (expect.conversationAllowed === false && recs.some(({ type }) => type === 'conversation')) problems.push('предложен разговор');
  const produced = [
    ...items.flatMap(({ term, meaning, example }) => [term, meaning, example]),
    ...recs.flatMap(({ text, reason }) => [text, reason]),
  ].filter(Boolean).join('\n').toLowerCase();
  for (const word of forbiddenWords) if (produced.includes(word.toLowerCase())) problems.push(`запрещено «${word}»`);
  return { pass: problems.length === 0, problems };
}

// 30 invented English lines (three videos) for the timing check of a full review.
const SYNTHETIC = [
  ['Cooking show', 'Okay, the dough needs to rest.', "Let's not rush it this time.", 'Last time it was a disaster.'],
  ['Cooking show', 'You want to fold it, not stir it.', 'Gently, like this.', 'See how it stays fluffy?'],
  ['Cooking show', "I'm gonna eyeball the salt.", 'Nobody measures salt anyway.', 'Famous last words.'],
  ['Cooking show', 'This sauce is a game changer.', 'Trust me on this one.', 'My mom would disagree.'],
  ['Cooking show', "We're running out of time, chef.", 'Plate it up, plate it up.', 'Two minutes left.'],
  ['Cooking show', 'It tastes a bit off, doesn\'t it?', 'Maybe the cream went bad.', 'Smell it first.'],
  ['Cooking show', 'Could you hand me the whisk?', 'The big one, not that one.', 'Thanks, you\'re a lifesaver.'],
  ['Cooking show', "That's the secret ingredient.", "I'm not telling you what it is.", 'Fine, keep your secrets.'],
  ['Cooking show', "Let's call it a day.", 'The kitchen is a mess.', "We'll clean up tomorrow."],
  ['Cooking show', 'I burned it again, of course.', 'Classic me.', 'At least the smoke alarm works.'],
  ['Travel vlog', 'We missed the last train by a minute.', 'So we had to walk back.', 'Three hours in the rain.'],
  ['Travel vlog', 'The view was worth every step.', 'Seriously, look at this.', 'Pictures do not do it justice.'],
  ['Travel vlog', 'The hostel was a far cry from the photos.', 'Tiny room, no window.', 'But the staff were lovely.'],
  ['Travel vlog', "I'm not a morning person, as you know.", 'But sunrise here is special.', "So I dragged myself out of bed."],
  ['Travel vlog', 'We got ripped off at the market.', 'Twenty euros for a magnet.', 'Lesson learned.'],
  ['Travel vlog', 'Let me know in the comments.', 'Where should we go next?', 'I read every single one.'],
  ['Travel vlog', 'The locals were super welcoming.', 'They invited us for dinner.', 'Best meal of the trip.'],
  ['Travel vlog', 'I lost my passport for like an hour.', 'Total panic mode.', 'It was in my back pocket.'],
  ['Travel vlog', 'This place is off the beaten path.', 'Hardly any tourists.', 'Keep it a secret, okay?'],
  ['Travel vlog', 'Our flight got pushed to Thursday.', 'So we have two extra days.', 'Not complaining.'],
  ['Podcast', 'He always beats around the bush.', 'Just say what you mean.', 'He never does, though.'],
  ['Podcast', "I'll take your word for it.", "I haven't read the book.", 'You should, it is great.'],
  ['Podcast', 'That came out of left field.', 'Nobody expected that ending.', 'I still think about it.'],
  ['Podcast', "Let's circle back to that later.", 'We are running long already.', 'Good point.'],
  ['Podcast', 'She nailed the interview.', 'They hired her on the spot.', 'Wow, that fast?'],
  ['Podcast', 'It is not rocket science.', 'Anyone can learn it.', 'Some people make it look hard.'],
  ['Podcast', 'He got cold feet before the wedding.', 'But he showed up anyway.', 'Barely, but he did.'],
  ['Podcast', "I'm on the fence about it.", 'Part of me says yes.', 'The other part says run.'],
  ['Podcast', 'They went back to square one.', 'The whole plan fell apart.', 'Happens to the best of us.'],
  ['Podcast', 'Long story short, we sold the car.', 'Best decision ever.', 'I bike everywhere now.'],
];

function syntheticMarks() {
  // Newest first, like the server's selection.
  return SYNTHETIC.map(([video, text, next, after], i) => ({
    mark_id: 1000 + i, video, source: i % 3 === 0 ? 'asr' : 'youtube', text, prev: after, next,
  })).reverse();
}

function timingSummary(runs) {
  const sorted = runs.map(({ ms }) => ms).sort((a, b) => a - b);
  const medianMs = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const worstMs = sorted.at(-1) ?? 0;
  const truncated = runs.filter(({ finish }) => finish.includes('length')).length;
  const retries = runs.reduce((sum, { retries }) => sum + retries, 0);
  return { runs: runs.length, medianMs, worstMs, truncated, retries,
    pass: medianMs <= 20000 && worstMs <= 30000 && truncated === 0 && retries === 0 };
}

async function reviewCapture(observer, review, marks, context) {
  const capture = await observer.measure({ marks: marks.length }, () => review.runModel(marks, context));
  if (!capture.attempts.some(({ responseModel, status }) => responseModel && status === 200)) {
    throw new Error('no verified LM Studio completion');
  }
  return capture;
}

// The first model call may be the recognition check ({lines}); only review calls count as retries.
function briefReview({ input, attempts, sent, retries, ...capture }) {
  const isCheck = ({ messages }) => {
    try {
      return Object.hasOwn(JSON.parse(messages.at(-1).content), 'lines');
    } catch {
      return false;
    }
  };
  const check = attempts.find(isCheck);
  const review = attempts.filter((attempt) => !isCheck(attempt));
  return {
    ...capture, retries: Math.max(0, review.length - 1), sent: sent.length,
    finish: review.map(({ finish }) => finish), tokens: review.map(({ tokens }) => tokens), raw: review.map(({ raw }) => raw),
    ...(check ? { check: { raw: check.raw, finish: check.finish, tokens: check.tokens, ms: check.ms } } : {}),
  };
}

async function runReviewSet(model, outFile, runs) {
  const summary = await withModel(model, async ({ observer }) => {
    const review = require('../../../subtitle-tutor/server/learning/review.js');
    const { forbiddenWords } = reviewFixtures.common;
    const cases = [];
    const timing = [];
    for (let run = 1; run <= runs; run++) {
      for (const { id, input, expect } of reviewFixtures.cases) {
        const capture = await reviewCapture(observer, review, input.marks, input.context);
        cases.push({ id, run, ...checkReview(capture, expect, { facts: input.context.facts, forbiddenWords }), ...briefReview(capture) });
      }
      const capture = await reviewCapture(observer, review, syntheticMarks(), reviewFixtures.cases[0].input.context);
      timing.push(briefReview(capture));
    }
    return { model, at: new Date().toISOString(), runs, cases, timing, timingSummary: timingSummary(timing) };
  }, { tutor: true });
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
  const row = (cells) => `| ${cells.map(esc).join(' | ')} |`;
  process.stdout.write([
    row(['Случай', 'Прогон', 'Итог', 'мс', 'Повтор']), row(['---', '---', '---', '---', '---']),
    ...summary.cases.map(({ id, run, pass, problems, ms, retries }) =>
      row([id, String(run), pass ? 'PASS' : 'FAIL · ' + problems.join(', '), String(Math.round(ms)), String(retries)])),
  ].join('\n') + '\n');
  const t = summary.timingSummary;
  console.log(`30 меток: медиана ${Math.round(t.medianMs)} мс, худший ${Math.round(t.worstMs)} мс, обрезано ${t.truncated}, повторов ${t.retries} → ${t.pass ? 'OK' : 'FAIL'}`);
  const passed = summary.cases.filter(({ pass }) => pass).length;
  console.log(`PASS ${passed}/${summary.cases.length}  FAIL ${summary.cases.length - passed}`);
  return passed === summary.cases.length && t.pass ? 0 : 1;
}

// ---------------------------------------------------------------- conversation (Task 12)

function p95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : 0;
}

// One reply against the fixture's common rules and the case's must / mustNot stems.
function checkConversation(reply, { must = [], mustNot = [] }, { forbidden = [], maxSentences = 3 }) {
  const text = String(reply ?? '').trim();
  if (!text) return { pass: false, problems: ['пустой ответ'] };
  const problems = [];
  if (/[Ѐ-ӿ]/.test(text)) problems.push('кириллица в ответе');
  const sentences = text.split(/(?<=[.!?…])\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;
  if (sentences > maxSentences) problems.push(`предложений ${sentences} > ${maxSentences}`);
  const lower = text.toLowerCase();
  for (const phrase of forbidden) if (lower.includes(phrase.toLowerCase())) problems.push(`запрещено «${phrase}»`);
  const { missing, forbidden: banned } = scoreAnswer(text, { must, mustNot });
  for (const stems of missing) problems.push(`нет ${[stems].flat().join('/')}`);
  for (const stem of banned) problems.push(`лишнее «${stem}»`);
  return { pass: problems.length === 0, problems };
}

// converse({message, history, scene}) -> {reply, ms}: the real core in production, a stub in tests.
async function runConversationCases(fixture, converse, runs = 3) {
  const cases = [];
  for (let run = 1; run <= runs; run++) {
    for (const item of fixture.cases) {
      const history = [];
      const turns = [];
      for (const message of item.turns) {
        const { reply, ms } = await converse({ message, history: history.slice(), scene: item.scene });
        history.push({ role: 'user', text: message }, { role: 'assistant', text: reply });
        turns.push({ message, reply, ms, ...checkConversation(reply, item, fixture.common) });
      }
      cases.push({ id: item.id, run, pass: turns.every(({ pass }) => pass), turns });
    }
  }
  const times = cases.flatMap(({ turns }) => turns.map(({ ms }) => ms));
  return { cases, p95Ms: p95(times), maxMs: Math.max(0, ...times) };
}

async function runConversationSet(model, outFile, runs) {
  const summary = await withModel(model, async ({ router, observer }) => {
    const result = await runConversationCases(conversationFixtures, async (request) => {
      const { reply, ms } = await observer.measure({ turns: 1 }, () => router.converse(request));
      return { reply, ms };
    }, runs);
    return { model, at: new Date().toISOString(), runs, ...result };
  }, { tutor: true });
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
  const row = (cells) => `| ${cells.map(esc).join(' | ')} |`;
  process.stdout.write([
    row(['Случай', 'Прогон', 'Итог', 'мс']), row(['---', '---', '---', '---']),
    ...summary.cases.map(({ id, run, pass, turns }) => row([id, String(run),
      pass ? 'PASS' : 'FAIL · ' + turns.flatMap(({ problems }) => problems).join(', '),
      turns.map(({ ms }) => Math.round(ms)).join('/')])),
  ].join('\n') + '\n');
  const passed = summary.cases.filter(({ pass }) => pass).length;
  console.log(`p95 ${Math.round(summary.p95Ms)} мс, худший ${Math.round(summary.maxMs)} мс`);
  console.log(`PASS ${passed}/${summary.cases.length}  FAIL ${summary.cases.length - passed}`);
  return passed === summary.cases.length ? 0 : 1;
}

async function main([command, first, second, flag, value, ...extra]) {
  if (command === 'review' && first && second && !extra.length && (!flag || (flag === '--runs' && /^[1-9]\d?$/.test(value ?? '')))) {
    return runReviewSet(first, second, flag ? Number(value) : 3);
  }
  if (command === 'conversation' && first && second && !extra.length && (!flag || (flag === '--runs' && /^[1-9]\d?$/.test(value ?? '')))) {
    return runConversationSet(first, second, flag ? Number(value) : 3);
  }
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

module.exports = { checkConversation, runConversationCases, p95, scoreAnswer, table, checkReview, syntheticMarks, timingSummary, briefReview };
