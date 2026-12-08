'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const fixtures = require('./fixtures/translate-context.json');
const { buildSentences } = require('../../../subtitle-tutor/extension/lib/sentences.js');

const ROOT = path.resolve(__dirname, '../../..');
const BASE = 'http://localhost:1234/v1';
const OLD_PROMPTS = 'df8de10:subtitle-tutor/server/prompts.js';
const TARGET_BATCH_SIZE = 5;
const PREFETCH_SECONDS = 60;

function oldPrompts(tmp) {
  const file = path.join(tmp, 'prompts.js');
  fs.writeFileSync(file, execFileSync('git', ['show', OLD_PROMPTS], { cwd: ROOT }));
  return require(file).local;
}

function observeModel(lm, modelKey, { tutor = false } = {}) {
  const fetch = globalThis.fetch;
  const chat = lm.chat;
  let attempts;
  let mismatch;

  function verify(actual) {
    if (actual === modelKey) return;
    mismatch = new Error(`Expected LM Studio model "${modelKey}", got "${actual ?? '(none)'}".`);
    throw mismatch;
  }

  lm.chat = async (messages, options) => {
    const attempt = { messages, request: null, responseModel: null, raw: null };
    attempts.push(attempt);
    const start = performance.now();
    try {
      const { text } = await chat(messages, options);
      attempt.text = text;
      return { text };
    } catch (error) {
      attempt.error = error.message;
      throw error;
    } finally {
      attempt.ms = performance.now() - start;
    }
  };

  globalThis.fetch = async (url, options) => {
    if (url === BASE.replace(/\/v1$/, '/api/v1/models')) return fetch(url, options);
    if (url !== BASE + '/chat/completions') throw new Error(`Unexpected request to ${url}`);
    const attempt = attempts.at(-1);
    const request = JSON.parse(options.body);
    attempt.request = request;
    verify(tutor ? lm.state.tutorModel : lm.state.textModel);
    verify(request.model);
    const start = performance.now();
    try {
      const response = await fetch(url, options);
      const body = await response.clone().text();
      attempt.status = response.status;
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        attempt.rawBody = body;
        return response;
      }
      const choice = payload?.choices?.[0];
      attempt.raw = choice?.message?.content ?? null;
      attempt.reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning ?? null;
      attempt.finish = choice?.finish_reason ?? null;
      attempt.tokens = payload?.usage?.completion_tokens ?? null;
      attempt.responseModel = payload?.model ?? null;
      if (attempt.responseModel != null || (response.ok && choice)) verify(attempt.responseModel);
      return response;
    } finally {
      attempt.httpMs = performance.now() - start;
    }
  };

  return {
    async measure(input, fn) {
      attempts = [];
      const start = performance.now();
      let result;
      try {
        result = await fn();
      } catch (error) {
        throw mismatch ?? new Error(error.detail || error.message, { cause: error });
      }
      // The router can catch errors from a retry and return the first answer.
      if (mismatch) throw mismatch;
      return { input, ...result, ms: performance.now() - start, retries: Math.max(0, attempts.length - 1), attempts };
    },
    restore() {
      globalThis.fetch = fetch;
      lm.chat = chat;
    },
  };
}

async function translateOld(lm, prompts, { lines, from, to }) {
  const user = lines.map((line, i) => `${i + 1}. ${line.replace(/\s+/g, ' ').trim()}`).join('\n');
  const { text } = await lm.chat([
    { role: 'system', content: prompts.translateLines(from, to) },
    { role: 'user', content: user },
  ], { maxTokens: Math.min(1500, 60 + user.length * 2), temperature: 0, timeoutMs: 20000 });
  const result = lines.map(() => '');
  for (const row of text.split('\n')) {
    const match = row.match(/^\s*(\d+)[.)]\s*(.*)$/);
    if (!match) continue;
    const index = Number(match[1]) - 1;
    if (index >= 0 && index < result.length && match[2].trim()) result[index] = match[2].trim();
  }
  return { result, provider: 'gemma', fallback: null, unsure: [] };
}

async function lineRequests({ cues, direction, observer, lm, prompts, router }) {
  const texts = cues.map(({ text }) => text);
  const old = [];
  const current = [];
  for (let first = 0; first < texts.length; first += TARGET_BATCH_SIZE) {
    const end = first + TARGET_BATCH_SIZE;
    // Hold target windows constant when comparing the prompts. The old route drops the cached preceding cue.
    const input = {
      ...direction,
      lines: texts.slice(first, end),
      droppedBefore: first ? texts[first - 1] : null,
    };
    old.push(await observer.measure(input, () => translateOld(lm, prompts, input)));
    const context = (start, stop, edge) => cues.slice(start, stop)
      .filter(({ start }) => Math.abs(start - cues[edge].start) <= 10)
      .map(({ text }) => text);
    const before = context(Math.max(first - 2, 0), first, first);
    const after = context(end, end + 2, Math.min(end, cues.length) - 1);
    const withContext = { ...direction, lines: input.lines, before, after };
    current.push(await observer.measure(withContext, () => router.translateLines(withContext)));
  }
  return { 'old-lines': old, 'new-lines': current };
}

async function sentenceRequests({ sentences, fixture, direction, config, observer, router, video, next }) {
  const previous = config.translation.sentenceNext;
  config.translation.sentenceNext = next;
  const requests = [];
  const translated = new Map();
  try {
    for (const [i, cue] of sentences.entries()) {
      const before = [translated.get(i - 2), translated.get(i - 1)].filter(Boolean);
      const after = sentences.slice(i + 1, i + 2).map(({ text }) => text);
      const input = {
        ...direction, ...cue, before, after,
        ...(video ? { title: fixture.title, channel: fixture.channel } : {}),
      };
      const request = await observer.measure(input, () => router.translateSentence(input));
      requests.push(request);
      if (!request.unsure && request.result) translated.set(i, { text: cue.text, translation: request.result });
    }
    return requests;
  } finally {
    config.translation.sentenceNext = previous;
  }
}

// tutor: also select the model for role tutor (review); LM Studio must hold it with context 8192.
async function withModel(modelKey, run, { tutor = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-tutor-translate-context-'));
  process.env.ST_DATA_DIR = tmp;
  process.env.ST_LEARNING_DB = path.join(tmp, 'learning.db');
  process.env.ST_LOG_DIR = path.join(tmp, 'logs');
  let observer;
  let db;
  try {
    const config = require('../../../subtitle-tutor/server/settings.js').get();
    Object.assign(config.lmstudio, {
      baseUrl: BASE, model: modelKey, modelMatch: modelKey,
      // Text only by default: avoid a tutor selection and its separate context-length requirement.
      tutorModelMatch: tutor ? modelKey : '\0', manageLoading: false,
    });
    const lm = require('../../../subtitle-tutor/server/lmstudio.js');
    db = require('../../../subtitle-tutor/server/learning/db.js').db;
    const router = require('../../../subtitle-tutor/server/router.js');
    await lm.refresh();
    if (!lm.state.reachable) throw new Error(lm.state.lastError);
    if (lm.state.textModel !== modelKey || (tutor && lm.state.tutorModel !== modelKey) ||
        !lm.state.loadedModels.includes(modelKey)) {
      throw new Error(`Load the exact LM Studio model key "${modelKey}" before running. Selected: ${lm.state.textModel ?? '(none)'}; loaded: ${lm.state.loadedModels.join(', ') || '(none)'}.`);
    }
    observer = observeModel(lm, modelKey, { tutor });
    return await run({ tmp, config, lm, router, observer });
  } finally {
    observer?.restore();
    db?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function run(modelKey, outFile) {
  return withModel(modelKey, async ({ tmp, config, lm, router, observer }) => {
    const prompts = oldPrompts(tmp);
    const warmup = await observer.measure('warm-up', () => lm.chat([
      { role: 'system', content: 'Reply with OK.' }, { role: 'user', content: 'ping' },
    ], { maxTokens: 16, temperature: 0 }));
    const output = { model: modelKey, at: new Date().toISOString(), oldPrompts: OLD_PROMPTS, warmup, directions: {} };

    for (const [from, to] of [['en', 'ru'], ['ru', 'en']]) {
      const fixture = fixtures[from];
      const common = { direction: { from, to }, fixture, config, observer, lm, prompts, router };
      const clips = {
        whisper: fixture.passage.map(({ start, end, whisper: text }) => ({ start, end, text })),
        punctuated: fixture.passage.map(({ start, overlapEnd: end, text }) => ({ start, end, text })),
        idioms: fixture.idioms,
      };
      const cases = { lines: {}, sentences: {} };
      output.directions[`${from}>${to}`] = cases;
      for (const [name, cues] of Object.entries(clips)) {
        cases.lines[name] = await lineRequests({ ...common, cues });
      }
      for (const name of ['punctuated', 'idioms']) {
        const cues = clips[name];
        const sentences = buildSentences(cues, { lang: from });
        const sentenceCase = { ...common, sentences, fixture: name === 'idioms' ? fixture.idiomVideo : fixture };
        const variants = {
          video: await sentenceRequests({ ...sentenceCase, video: true, next: false }),
        };
        if (name === 'punctuated') {
          variants['no-video'] = await sentenceRequests({ ...sentenceCase, video: false, next: false });
          variants['video-next'] = await sentenceRequests({ ...sentenceCase, video: true, next: true });
        }
        cases.sentences[name] = { cues, variants };
      }
    }
    fs.writeFileSync(outFile, JSON.stringify(output, null, 2) + '\n');
    console.log(`Saved ${outFile}`);
  });
}

function prefetch(requests, speed, videoSeconds, workSeconds) {
  let ready = -PREFETCH_SECONDS / speed;
  let late = 0;
  let unsure = 0;
  for (const { input, ms, result, unsure: uncertain } of requests) {
    const deadline = input.start / speed;
    ready = Math.max(ready, deadline - PREFETCH_SECONDS / speed) + ms / 1000;
    if (ready > deadline) late++;
    if (uncertain || !result) unsure++;
  }
  return { keepsAhead: late === 0 && unsure === 0 && workSeconds * speed <= videoSeconds, late, unsure };
}

function timing(cues, requests) {
  if (!cues.length || !requests.length) throw new Error('Timing requires timed cues and sentence requests.');
  let speechSeconds = 0;
  let speechEnd = cues[0].start;
  for (const { start, end } of cues) {
    speechSeconds += Math.max(0, end - Math.max(start, speechEnd));
    speechEnd = Math.max(speechEnd, end);
  }
  const videoSeconds = speechEnd; // Fixtures start at t=0; gaps count only toward video time.
  const totalMs = requests.reduce((sum, { ms }) => sum + ms, 0);
  return {
    sentencesPerSpeechMinute: 60 * requests.length / speechSeconds,
    meanMs: totalMs / requests.length,
    maxMs: Math.max(...requests.map(({ ms }) => ms)),
    modelSecondsPerVideoMinute: 60 * totalMs / 1000 / videoSeconds,
    at1x: prefetch(requests, 1, videoSeconds, totalMs / 1000),
    at1_5x: prefetch(requests, 1.5, videoSeconds, totalMs / 1000),
  };
}

const esc = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ↵ ');

function lineRows(requests) {
  return requests.flatMap(({ input, result, unsure }) => input.lines.map((source, i) => ({
    source, translation: result[i], unsure: unsure.includes(i),
  })));
}

function table(fileA, fileB) {
  const runs = [fileA, fileB].map((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  const out = ['# Перевод субтитров по Alt+T', ''];
  const heading = (columns) => {
    out.push(`| ${columns.map(esc).join(' | ')} |`, `| ${columns.map(() => '---').join(' | ')} |`);
  };
  const row = (...cells) => out.push(`| ${cells.map(esc).join(' | ')} |`);
  const answer = (translation, unsure) => (translation || '∅') + (unsure ? ' ⚠' : '');

  for (const direction of Object.keys(runs[0].directions)) {
    const pairs = runs.map(({ directions }) => directions[direction]);
    out.push(`## ${direction.replace('>', ' → ')}`, '');
    for (const name of Object.keys(pairs[0].lines)) {
      out.push(`### Строки · ${name}`, '');
      const modes = ['old-lines', 'new-lines'];
      heading(['Исходная строка', ...runs.flatMap(({ model }) => modes.map((mode) => `${model} · ${mode}`))]);
      const columns = pairs.flatMap(({ lines }) => modes.map((mode) => lineRows(lines[name][mode])));
      columns[0].forEach(({ source }, i) => row(source, ...columns.map((col) => answer(col[i].translation, col[i].unsure))));
      row('Повторы', ...pairs.flatMap(({ lines }) => modes.map((mode) => lines[name][mode].reduce((sum, { retries }) => sum + retries, 0))));
      out.push('');
    }
    for (const name of Object.keys(pairs[0].sentences)) {
      out.push(`### Предложения · ${name}`, '',
        'В столбце old-lines показаны целые реплики, которые пересекают предложение по времени. Одна реплика может встречаться в нескольких строках.', '');
      const { cues, variants } = pairs[0].sentences[name];
      const modes = ['old-lines', ...Object.keys(variants)];
      heading(['Исходное предложение', ...runs.flatMap(({ model }) => modes.map((mode) => `${model} · ${mode}`))]);
      const columns = pairs.flatMap(({ lines, sentences }) => {
        const old = lines[name]['old-lines'];
        const oldRows = lineRows(old);
        const aligned = variants.video.map(({ input }) => {
          const overlapping = cues.flatMap(({ start, end }, i) => {
            const cueEnd = Math.min(end, cues[i + 1]?.start ?? end);
            return start < input.end && cueEnd > input.start ? [answer(oldRows[i].translation, oldRows[i].unsure)] : [];
          });
          return overlapping.join(' / ');
        });
        return [
          { answers: aligned, requests: old },
          ...Object.values(sentences[name].variants).map((requests) => ({
            requests, answers: requests.map(({ result, unsure }) => answer(result, unsure)),
          })),
        ];
      });
      variants.video.forEach(({ input }, i) => row(input.text, ...columns.map(({ answers }) => answers[i])));
      row('Повторы', ...columns.map(({ requests }) => requests.reduce((sum, { retries }) => sum + retries, 0)));
      out.push('');
    }
  }

  out.push('## Скорость и предзагрузка на 60 с', '',
    'Время запроса включает повторы и выбор модели. Наложения реплик считаются один раз. Для проверки дедлайнов перевод начинается за 60 секунд видео до старта, идёт последовательно и берёт реплики в пределах окна. «Да» требует соблюдения дедлайнов, принятых переводов и достаточной пропускной способности на длительном видео.', '');
  heading(['Направление', 'Набор', 'Модель', 'Режим', 'Предл./мин речи', 'Среднее, мс', 'Макс., мс',
    'Сек. модели/мин видео', '1×', '1.5×']);
  const verdict = ({ keepsAhead, late, unsure }) => keepsAhead ? 'да' : `нет (опоздали ${late}, сомнительных ${unsure})`;
  for (const { model, directions } of runs) {
    for (const [direction, { sentences }] of Object.entries(directions)) {
      for (const [name, { cues, variants }] of Object.entries(sentences)) {
        for (const [variant, requests] of Object.entries(variants)) {
          const stats = timing(cues, requests);
          row(direction.replace('>', ' → '), name, model, variant, stats.sentencesPerSpeechMinute.toFixed(2),
            stats.meanMs.toFixed(1), stats.maxMs.toFixed(1), stats.modelSecondsPerVideoMinute.toFixed(2),
            verdict(stats.at1x), verdict(stats.at1_5x));
        }
      }
    }
  }
  return out.join('\n') + '\n';
}

async function main([command, first, second, ...extra]) {
  if (first && second && !extra.length) {
    if (command === 'run') return run(first, second);
    if (command === 'table') return process.stdout.write(table(first, second));
  }
  throw new Error('Usage: node translate-context.js run <model-key> <out.json> | table <a.json> <b.json>');
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, timing, withModel, translateOld, esc };
