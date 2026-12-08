'use strict';

function isSpeech(source) {
  return /\p{L}/u.test(source) && !/^\[[^\[\]]+\]$/u.test(source.trim());
}

const numberWords = {
  en: ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
  ru: ['', 'один одна одно', 'два две двое', 'три трое', 'четыре четверо', 'пять пятеро',
    'шесть шестеро', 'семь семеро', 'восемь восьмеро', 'девять девятеро'],
};
const russianMonths = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const romanTens = ['', 'X', 'XX', 'XXX', 'XL', 'L', 'LX', 'LXX', 'LXXX', 'XC'];
const romanOnes = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

function compactDigits(text) {
  return text.replace(/(?<=\p{Nd})[, .\u00a0\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu, '');
}

function hasNumbers(source, translation, from, to) {
  source = compactDigits(source);
  translation = compactDigits(translation);
  if (from === 'en' && to === 'ru') {
    // Recognize numeric formats commonly changed in Russian subtitles.
    const times = new Set(translation.match(/\b\d{1,2}:[0-5]\d\b/g));
    const dates = new Set((translation.toLowerCase().match(/\b\d{1,2}\s+\p{L}+/gu) || [])
      .map((date) => date.replace(/\s+/g, ' ')));
    const words = new Set(translation.match(/\p{L}+/gu));
    source = source
      .replace(/\b(1[0-2]|[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b\.?/gi, (text, hour, minute, meridiem) => {
        const clockHour = Number(hour) % 12 + (meridiem.toLowerCase() === 'p' ? 12 : 0);
        const time = `${clockHour}:${minute || '00'}`;
        return times.has(time) || times.has(time.padStart(5, '0')) ? ' ' : text;
      })
      .replace(/\b(1[0-2]|[1-9])\/(3[01]|[12]\d|[1-9])\b/g,
        (text, month, day) => dates.has(`${day} ${russianMonths[month - 1]}`) ? ' ' : text)
      .replace(/\b([1-9]\d?)(?:st|nd|rd|th)(?=\s+century\b)/gi,
        (text, n) => words.has(romanTens[Math.floor(n / 10)] + romanOnes[n % 10]) ? ' ' : text);
  }
  const digits = new Set(translation.match(/\p{Nd}+/gu));
  const words = new Set(translation.toLowerCase().match(/\p{L}+/gu));
  return (source.match(/\p{Nd}+/gu) || []).every((n) =>
    digits.has(n) || numberWords[to]?.[n]?.split(' ').some((word) => words.has(word)));
}

function checkOne(source, translation, from, to) {
  source = source.trim();
  if (!isSpeech(source)) return null;
  const tr = translation?.trim() || '';
  if (!tr) return 'empty';
  if (tr.length > (to === 'ru' ? 1.6 : 1.5) * source.length + 15) return 'long';
  if (tr.length < 0.35 * source.length - 5) return 'short';
  if (/\p{Nd}/u.test(source) && !hasNumbers(source, tr, from, to)) return 'numbers';
  return null;
}

function stems(text) {
  const words = text.toLowerCase().match(/\p{L}{4,}/gu) || [];
  return new Set(words.map((word) => word.slice(0, 5)));
}

function jaccard(a, b) {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared || 1);
}

function suspects(sources, translations, from, to, { known = [], ignoreNumbers = false } = {}) {
  const flagged = sources.map((source, i) => {
    if (known[i]) return false;
    const reason = checkOne(source, translations[i], from, to);
    return !!reason && !(ignoreNumbers && reason === 'numbers');
  });
  const answers = sources.map((source, i) => isSpeech(source) ? stems(translations[i] || '') : new Set());
  for (let i = 1; i < sources.length; i++) {
    const [a, b] = [answers[i - 1], answers[i]];
    if (a.size < 4 || b.size < 4 || jaccard(a, b) < 0.5) continue;
    const [prev, next] = [sources[i - 1].trim().toLowerCase(), sources[i].trim().toLowerCase()];
    if (prev === next || jaccard(stems(prev), stems(next)) >= 0.3) continue;
    if (!known[i - 1]) flagged[i - 1] = true;
    if (!known[i]) flagged[i] = true;
  }
  return flagged.flatMap((bad, i) => bad ? [i] : []);
}

module.exports = { suspects, checkOne };
