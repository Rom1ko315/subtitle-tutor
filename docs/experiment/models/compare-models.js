'use strict';
// Same inputs, same prompts and parameters as the server (server/prompts.js, router.js, lmstudio.js),
// sent straight to LM Studio so the raw model output is visible.
//   node compare-models.js run <model-key> <out.json>    (the model must already be loaded)
//   node compare-models.js table <a.json> <b.json>       markdown comparison
// The dictionary prompt is used without adapt.dictionaryHint (that part depends on the learner's data).
const fs = require('fs');
const path = require('path');

const SERVER = path.resolve(__dirname, '../../../subtitle-tutor/server');
const prompts = require(path.join(SERVER, 'prompts.js'));
const { stripReasoning } = require(path.join(SERVER, 'lmstudio.js'));
const { parseJsonLoose } = require(path.join(SERVER, 'claude.js'));
const BASE = 'http://localhost:1234/v1';
const RUNS = 2;

const EN = [
  'So I finally decided to bite the bullet and',
  'quit my job at the bank.',
  'Honestly, it was a long time coming.',
  'My boss kept moving the goalposts every single quarter.',
  "I'm not gonna lie, I was kind of freaking out.",
  'But you know what they say — no pain, no gain.',
  "Anyway, let's get into it.",
  'First up: how I actually saved enough money to make the jump.',
  "Spoiler alert, it wasn't pretty.",
  'Make sure to stick around till the end.',
];
const RU = [
  'Короче, мы опоздали на последнюю электричку,',
  'и пришлось ловить такси посреди ночи.',
  'Водитель всю дорогу травил анекдоты.',
  'Я чуть со смеху не помер.',
  'В итоге доехали только к трём утра.',
  'Ну и ладно, зато будет что вспомнить.',
  'Он сказал, что это не его забота.',
  'Давай не будем загадывать наперёд.',
];
const WORDS = [
  ['bite the bullet', 'So I finally decided to bite the bullet and quit my job.'],
  ['goalposts', 'My boss kept moving the goalposts every single quarter.'],
  ['freaking out', "I'm not gonna lie, I was kind of freaking out."],
  ['thorough', 'The inspection was surprisingly thorough.'],
  ['copes', "I don't know how she copes with three kids and a full-time job."],
];
const ASR = [
  [12.0, 'so what were gonna do today is'],
  [14.1, 'talk about how to make a sour dough starter'],
  [17.3, 'from scratch its actually way easier than'],
  [19.8, 'you think all you need is flour and water'],
  [23.5, 'and a little bit of patients'],
  [26.0, 'first grab a clean jar'],
];

const cyr = (s) => (String(s).match(/[а-яё]/gi) || []).length;
const lat = (s) => (String(s).match(/[a-z]/gi) || []).length;
const isRu = (s) => cyr(s) > lat(s);

async function call(model, system, user, { maxTokens, temperature }) {
  const t0 = Date.now();
  const r = await fetch(BASE + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      max_tokens: maxTokens, temperature, reasoning_effort: 'none', stream: false,
    }),
  });
  const j = await r.json();
  const ms = Date.now() - t0;
  const msg = j.choices?.[0]?.message || {};
  const raw = msg.content ?? '';
  return {
    ms, raw, text: stripReasoning(raw), tokens: j.usage?.completion_tokens,
    reasoning: (msg.reasoning_content || msg.reasoning || '').length, // > 0 means it thought anyway
    thoughtInText: raw !== stripReasoning(raw),
    finish: j.choices?.[0]?.finish_reason, error: j.error?.message,
  };
}

async function repeat(fn) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await fn());
  return { ...runs[0], msAll: runs.map((r) => r.ms), same: runs.every((r) => r.text === runs[0].text) };
}

function parseLines(out, n) {
  const res = Array(n).fill('');
  for (const row of String(out).split('\n')) {
    const m = row.match(/^\s*(\d+)[.)]\s*(.*)$/);
    if (m && m[1] - 1 < n && m[2].trim()) res[m[1] - 1] = m[2].trim();
  }
  return res;
}

async function run(model, outFile) {
  await call(model, 'Reply with OK.', 'ping', { maxTokens: 5, temperature: 0 }); // warm-up
  const out = { model, at: new Date().toISOString(), translate: {}, dictionary: [], cleanup: null };

  for (const [from, to, lines] of [['en', 'ru', EN], ['ru', 'en', RU]]) {
    const input = lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
    const r = await repeat(() => call(model, prompts.local.translateLines(from, to), input, { maxTokens: Math.min(1500, 60 + input.length * 2), temperature: 0.2 }));
    const parsed = parseLines(r.text, lines.length);
    out.translate[`${from}>${to}`] = {
      ...r, input: lines, lines: parsed,
      missing: parsed.filter((x) => !x).length,
      wrongLang: parsed.filter((x) => x && isRu(x) !== (to === 'ru')).length,
    };
  }

  for (const [word, context] of WORDS) {
    const user = `Word: ${word}\nContext: ${context}`;
    const r = await repeat(() => call(model, prompts.local.dictionary('ru', 'en'), user, { maxTokens: 250, temperature: 0.1 }));
    const j = parseJsonLoose(r.text);
    const ok = j && typeof j === 'object' && !Array.isArray(j);
    out.dictionary.push({
      ...r, word, context, json: ok ? j : null, jsonOk: !!ok,
      meaningRu: ok ? isRu(j.meaning || '') : null,
      exampleEn: ok ? !isRu(j.example || '') : null,
      exampleTrRu: ok ? isRu(j.example_translation || '') : null,
    });
  }

  const input = ASR.map(([s, t]) => `[${s.toFixed(1)}] ${t}`).join('\n');
  const r = await repeat(() => call(model, prompts.local.cleanup(), input, { maxTokens: Math.min(1500, 40 + input.length), temperature: 0.1 }));
  const rows = String(r.text).split('\n').map((row) => row.match(/^\s*\[(\d+(?:\.\d+)?)\]\s*(.*)$/)).filter((m) => m && m[2].trim());
  out.cleanup = { ...r, input, parsedRows: rows.length, formatOk: rows.length > 0, wrongLang: rows.some((m) => isRu(m[2])) };

  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(`saved ${outFile}`);
}

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ⏎ ');
const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);

function table(fileA, fileB) {
  const A = JSON.parse(fs.readFileSync(fileA, 'utf8'));
  const B = JSON.parse(fs.readFileSync(fileB, 'utf8'));
  const o = [];
  o.push(`## Время ответа, мс (среднее по ${RUNS} запускам)`, '', `| Задача | ${A.model} | ${B.model} |`, '|---|---:|---:|');
  for (const k of Object.keys(A.translate)) o.push(`| перевод ${k}, ${A.translate[k].input.length} строк | ${avg(A.translate[k].msAll)} | ${avg(B.translate[k].msAll)} |`);
  o.push(`| словарь, 5 слов (сумма) | ${A.dictionary.reduce((s, d) => s + avg(d.msAll), 0)} | ${B.dictionary.reduce((s, d) => s + avg(d.msAll), 0)} |`);
  o.push(`| чистка распознавания, 6 строк | ${avg(A.cleanup.msAll)} | ${avg(B.cleanup.msAll)} |`, '');

  o.push('## Сбои', '', `| Проверка | ${A.model} | ${B.model} |`, '|---|---|---|');
  const fails = (X) => ({
    missing: Object.values(X.translate).reduce((s, t) => s + t.missing, 0),
    wrongLang: Object.values(X.translate).reduce((s, t) => s + t.wrongLang, 0),
    json: X.dictionary.filter((d) => !d.jsonOk).length,
    dictLang: X.dictionary.filter((d) => d.jsonOk && (!d.meaningRu || !d.exampleEn || !d.exampleTrRu)).length,
    cleanFmt: X.cleanup.formatOk ? 0 : 1,
    cleanLang: X.cleanup.wrongLang ? 1 : 0,
    thought: [...Object.values(X.translate), ...X.dictionary, X.cleanup].filter((r) => r.reasoning || r.thoughtInText).length,
    unstable: [...Object.values(X.translate), ...X.dictionary, X.cleanup].filter((r) => !r.same).length,
  });
  const fa = fails(A), fb = fails(B);
  const rows = [
    ['пропущенные строки перевода', 'missing'], ['строки перевода не на том языке', 'wrongLang'],
    ['словарь: сломанный JSON', 'json'], ['словарь: язык полей перепутан', 'dictLang'],
    ['чистка: сломан формат «[сек] текст»', 'cleanFmt'], ['чистка: ответ не на английском', 'cleanLang'],
    ['модель «думала» вопреки reasoning_effort: none', 'thought'], ['ответ менялся между запусками', 'unstable'],
  ];
  for (const [label, k] of rows) o.push(`| ${label} | ${fa[k]} | ${fb[k]} |`);
  o.push('');

  for (const k of Object.keys(A.translate)) {
    o.push(`## Перевод ${k}`, '', `| # | Оригинал | ${A.model} | ${B.model} |`, '|---|---|---|---|');
    A.translate[k].input.forEach((src, i) => o.push(`| ${i + 1} | ${esc(src)} | ${esc(A.translate[k].lines[i]) || '—'} | ${esc(B.translate[k].lines[i]) || '—'} |`));
    o.push('');
  }
  o.push('## Словарь', '', `| Слово | ${A.model} | ${B.model} |`, '|---|---|---|');
  const dict = (d) => (d.jsonOk ? `**${esc(d.json.word)}** ${esc(d.json.ipa)} (${esc(d.json.pos)}): ${esc(d.json.meaning)}. *${esc(d.json.example)}* — ${esc(d.json.example_translation)}` : `не JSON: \`${esc(d.text).slice(0, 160)}\``);
  A.dictionary.forEach((d, i) => o.push(`| ${esc(d.word)} | ${dict(d)} | ${dict(B.dictionary[i])} |`));
  o.push('', '## Чистка распознанного текста', '', '**Вход:**', '```', A.cleanup.input, '```');
  for (const X of [A, B]) o.push(`**${X.model}:**`, '```', X.cleanup.text, '```');
  return o.join('\n');
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'run') run(a, b).catch((e) => { console.error(e); process.exit(1); });
else if (cmd === 'table') console.log(table(a, b));
else console.log('usage: node compare-models.js run <model-key> <out.json> | table <a.json> <b.json>');
