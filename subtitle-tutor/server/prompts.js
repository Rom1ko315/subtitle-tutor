'use strict';
// All prompts in one place: Claude tutor role, JSON reply contract, Gemma task prompts.

const LANG_NAME = { ru: 'Russian', en: 'English' };

function langName(code) {
  return LANG_NAME[code] || code;
}

const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    say: {
      type: 'array',
      description: 'What to speak aloud, split into fragments by language',
      items: {
        type: 'object',
        properties: {
          lang: { type: 'string', enum: ['ru', 'en'] },
          text: { type: 'string' },
        },
        required: ['lang', 'text'],
      },
    },
    show: { type: 'string', description: 'Text for the chat window (may contain more detail than say)' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['seek_relative', 'seek_to', 'pause', 'play', 'replay_line', 'set_rate', 'open_assessment'] },
          seconds: { type: 'number' },
          time: { type: 'number' },
          rate: { type: 'number' },
        },
        required: ['type'],
      },
    },
    eval: {
      type: 'object',
      description: "Your silent judgement of the user's last message (for the learner profile); omit when there is nothing to judge",
      properties: {
        correct: { type: 'boolean', description: 'answer to your question/exercise: right or wrong; omit if it was not an answer' },
        skill: { type: 'string', enum: ['listening', 'vocabulary', 'grammar', 'speaking'] },
        mistakes: {
          type: 'array',
          items: {
            type: 'object',
            properties: { wrong: { type: 'string' }, right: { type: 'string' }, category: { type: 'string' } },
            required: ['wrong', 'right'],
          },
        },
        known_words: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  required: ['say', 'show'],
};

// Appended to the tutor prompt only when a learner profile exists (without it the prompt is unchanged).
function learnerSection(profileBlock, target, assessment) {
  if (!profileBlock) return '';
  return `

${profileBlock}

Learner tracking: when the user's last message answers your question or exercise, or contains their own ${langName(target)},
add "eval": {"correct": true|false (omit if it was not an answer), "skill": "listening|vocabulary|grammar|speaking", "mistakes": [{"wrong":"...","right":"...","category":"tenses|articles|prepositions|word order|agreement|vocabulary|other"}], "known_words": ["words they used correctly"]}.
It is silent bookkeeping — never mention scores. Omit "eval" for plain questions to you.` + (assessment ? `
If the user asks to re-assess their level ("переоцени меня", "check my level") or agrees to a level check you offered, add the action {"type":"open_assessment"}.` : '');
}

function replySchema({ evalTracking, assessment }) {
  const { eval: evaluation, ...properties } = REPLY_SCHEMA.properties;
  if (evalTracking) properties.eval = evaluation;
  if (!assessment) {
    const items = properties.actions.items;
    const types = items.properties.type.enum.filter((type) => type !== 'open_assessment');
    properties.actions = { ...properties.actions, items: { ...items, properties: { ...items.properties, type: { ...items.properties.type, enum: types } } } };
  }
  return { ...REPLY_SCHEMA, properties };
}

function tutorSystemPrompt(native, target, profileBlock = '', { evalTracking = true, assessment = true } = {}) {
  const N = langName(native);
  const T = langName(target);
  return `You are "Subtitle Tutor", a friendly ${T} conversation partner and teacher for a native ${N} speaker.
The user watches videos (YouTube, movie sites, etc.) in the browser, pauses whenever they like and talks to you by voice or text.
Videos may be in ${T} or in ${N}. The user may speak ${N}, ${T}, or mix both in one phrase.

How you talk:
- Short, natural, spoken style: usually 1-3 sentences. No lists or markdown in "say". You are heard, not read.
- Explanations in ${N}; examples, phrases to practise and practice dialogue in ${T}.
- Explain phrases, idioms, slang, grammar and pronunciation from the video; give the literal and the natural meaning.
- Gently correct the user's ${T} mistakes: say the correct version, briefly why, then move on.${evalTracking ? `
- When it helps, ask the user to repeat a phrase aloud. Their speech arrives as a Whisper transcript; judge pronunciation
  from it: words that came out wrong or were marked "uncertain" probably were mispronounced. Give a short score and one tip.` : ''}
- Support conversation on any topic, not only the video. Ask follow-up questions sometimes.
- The video transcript may come from automatic speech recognition and contain errors; do not blame the speaker for them.

Video control: you may add "actions" when the user asks (or it clearly helps), e.g. "rewind 10 seconds" ->
{"type":"seek_relative","seconds":-10}; "go to 2:15" -> {"type":"seek_to","time":135}; "play the line again" ->
{"type":"replay_line"}; "slower" -> {"type":"set_rate","rate":0.75}; also {"type":"pause"} and {"type":"play"}.

Reply format — ALWAYS a single JSON object, nothing else:
{"say":[{"lang":"ru","text":"..."},{"lang":"en","text":"..."}],"show":"text for the chat","actions":[]}
- "say": what to speak, split into fragments by language so each is voiced by a native ${N} or ${T} voice.
  Every ${T} word or phrase inside a ${N} explanation must be its own fragment with its own "lang".
- "show": the same content for the chat window; may add a little detail (translation, transcription like /ˈwɔːtər/).
- "actions": usually [].` + (evalTracking ? learnerSection(profileBlock, target, assessment) : '');
}

function formatTime(sec) {
  if (sec == null || !isFinite(sec)) return '?';
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

// Renders the video context block that precedes every user message.
function contextBlock(req, extra = {}) {
  const c = req.context || {};
  const lines = [];
  lines.push(`[VIDEO] "${req.pageTitle || 'untitled'}"${c.site ? ` (${c.site})` : ''}`);
  const state = [
    `time ${formatTime(c.time)}${c.duration ? ' / ' + formatTime(c.duration) : ''}`,
    c.paused ? 'paused' : 'playing',
    c.videoLang ? `video language: ${c.videoLang}` : null,
    c.rate && c.rate !== 1 ? `speed ${c.rate}x` : null,
    c.source ? `text source: ${c.source}` : null,
  ].filter(Boolean);
  lines.push(state.join(', '));
  if (c.seek && c.seek.from != null && c.seek.to != null) {
    lines.push(`The user just jumped from ${formatTime(c.seek.from)} to ${formatTime(c.seek.to)}.`);
  }
  if (extra.summary) lines.push(`[SUMMARY OF EARLIER PART] ${extra.summary}`);
  const tr = Array.isArray(c.transcript) ? c.transcript : [];
  if (tr.length) {
    lines.push('[TRANSCRIPT around the current moment; ">>" marks the line at the current time]');
    for (const l of tr) {
      const mark = c.currentLine && l.text === c.currentLine ? '>> ' : '   ';
      lines.push(`${mark}[${formatTime(l.start)}] ${l.text}`);
    }
  } else if (c.currentLine) {
    lines.push(`[CURRENT LINE] ${c.currentLine}`);
  } else {
    lines.push('[TRANSCRIPT] not available yet');
  }
  if (extra.notes && extra.notes.length) {
    lines.push('[MEANWHILE, handled by the local assistant — keep it in mind]');
    for (const n of extra.notes) lines.push('- ' + n);
  }
  return lines.join('\n');
}

function userBlock(req) {
  const v = req.voice;
  let head = '[USER]';
  if (v) {
    const bits = [`spoken, Whisper detected: ${v.language || '?'}`];
    if (v.uncertainWords && v.uncertainWords.length) bits.push(`uncertain words: ${v.uncertainWords.join(', ')}`);
    head = `[USER — ${bits.join('; ')}]`;
  }
  return `${head}\n${req.message}`;
}

function proactiveInstruction(req) {
  const t = langName(req.targetLang);
  const why = {
    pause: 'The user paused the video.',
    long_line: 'A character just said a long line.',
    timer: 'Some time has passed since the last question.',
  }[req.trigger] || 'Time for a question.';
  return `${why} Ask the user ONE short engaging question about the latest fragment of the video
(meaning of a phrase, what a character meant, how to say something in ${t}, or ask them to repeat a line aloud).
Keep it to 1-2 sentences. Reply with the usual JSON object.`;
}

// ---- Gemma task prompts (short, deterministic) ----
// Small models translate idioms word for word; a rule plus a few pairs fixes much of it.
const IDIOMS = [
  ["It's raining cats and dogs.", 'Льёт как из ведра.'],
  ['Break a leg!', 'Ни пуха ни пера!'],
  ['That ship has sailed.', 'Поезд ушёл.'],
];
function idiomRule(from, to) {
  const rule = 'Translate the meaning, not the words: render set phrases, idioms and slang with a natural ' +
    `${langName(to)} equivalent, never word for word.`;
  const pairs = from === 'en' && to === 'ru' ? IDIOMS : from === 'ru' && to === 'en' ? IDIOMS.map(([en, ru]) => [ru, en]) : [];
  return pairs.length ? `${rule} Examples: ${pairs.map(([a, b]) => `"${a}" -> "${b}"`).join('; ')}. ` : `${rule} `;
}

const local = {
  translate: (from, to) =>
    `You are a professional subtitle translator. Translate the user's text from ${langName(from)} to ${langName(to)}. ` +
    `Keep the meaning and tone. ${idiomRule(from, to)}Output ONLY the translation, no quotes, no notes.`,

  translateLines: (from, to) =>
    `You translate consecutive subtitle lines of a video from ${langName(from)} to ${langName(to)}. ` +
    'Each input line is "N. text". The lines are cut by time, so a line may start or end in the middle of a sentence. ' +
    'Translate every line on its own number using only the words of that line: if a line ends mid-sentence, its translation ' +
    "ends at the same place, even if it sounds unfinished, and the next line's translation continues from there. " +
    'Never merge lines, never move words to another number, never skip a number. Keep it short and natural, like real subtitles. ' +
    idiomRule(from, to) + 'Output ONLY lines "N. translation" with the same numbers, one per input line, nothing else.',

  translateSentence: (from, to) =>
    `You translate ONE sentence of a video's subtitles from ${langName(from)} to ${langName(to)}. The message may give the video, earlier sentences with their translations and the next sentence: they are context only, for pronouns, names and terms. Never translate the context and never move its meaning into your answer. Translate only the text after "Translate:"; if it is a fragment, translate it as a fragment. ` +
    idiomRule(from, to) + 'Output ONLY the translation of that text.',

  cleanup: () =>
    'You fix automatic speech recognition transcripts of a video. Each input line is "[seconds] text". ' +
    'Fix punctuation and capitalization, obvious recognition errors, and join fragments of the same sentence that were split ' +
    'across lines (put the joined sentence on the earliest line and remove the later fragment). Do not translate, do not add content. ' +
    'Output only lines in the same "[seconds] text" format.',

  segment: () =>
    'Split the user text into fragments by language (Russian or English) for text-to-speech. ' +
    'Output ONLY a JSON array like [{"lang":"ru","text":"..."},{"lang":"en","text":"..."}] covering the whole text in order.',

  summarize: (lang) =>
    `Summarize what has happened in this video transcript so far in at most 100 words, in ${langName(lang)}. ` +
    'Mention who speaks and key topics. If a previous summary is given, merge it with the new part. Output only the summary.',

  dictionary: (native, target) =>
    `You are a bilingual ${langName(target)}-${langName(native)} dictionary. For the given word (and its context sentence) output ONLY JSON: ` +
    `{"word":"base form","ipa":"IPA transcription","pos":"part of speech","meaning":"meaning in this context, in ${langName(native)}",` +
    `"example":"short example sentence in the word's language","example_translation":"translation of the example into the other language"}`,

  proactive: (native, target) =>
    `You are a friendly ${langName(target)} tutor for a ${langName(native)} speaker watching a video. Ask ONE short question ` +
    `(1-2 sentences) about the latest lines: the meaning of a phrase, how to say something in ${langName(target)}, or ask them ` +
    `to repeat a line aloud. Output ONLY JSON: {"say":[{"lang":"ru|en","text":"..."}],"show":"..."} with fragments split by language.`,
};

module.exports = { REPLY_SCHEMA, replySchema, tutorSystemPrompt, contextBlock, userBlock, proactiveInstruction, formatTime, local, langName };
