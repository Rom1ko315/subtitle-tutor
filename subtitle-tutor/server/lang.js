'use strict';
// Language helpers: last-resort RU/EN segmentation by alphabet, used when neither
// Claude nor Gemma provided [{lang, text}] segments.

const CYR = /[Ѐ-ӿ]/g;
const LAT = /[A-Za-z]/g;

function detectLang(text, fallback = 'en') {
  const c = (text.match(CYR) || []).length;
  const l = (text.match(LAT) || []).length;
  if (!c && !l) return fallback;
  return c >= l ? 'ru' : 'en';
}

// Splits mixed text into runs of the same language. Words without letters (numbers,
// punctuation) stick to the previous run, so "Скажи 'I am 25'" stays readable.
function segmentByScript(text, fallback = 'ru') {
  const tokens = String(text || '').split(/(\s+)/);
  const segs = [];
  let cur = null;
  for (const tok of tokens) {
    if (!tok) continue;
    const hasC = /[Ѐ-ӿ]/.test(tok);
    const hasL = /[A-Za-z]/.test(tok);
    const lang = hasC ? 'ru' : hasL ? 'en' : null;
    if (!cur) {
      cur = { lang: lang || fallback, text: tok };
    } else if (lang && lang !== cur.lang) {
      segs.push(cur);
      cur = { lang, text: tok };
    } else {
      cur.text += tok;
    }
  }
  if (cur) segs.push(cur);
  // Move leading punctuation/quotes of a run back is overkill; just trim and drop empties.
  return mergeTiny(segs.map((s) => ({ lang: s.lang, text: s.text.trim() })).filter((s) => /[\p{L}\p{N}]/u.test(s.text)));
}

// Merge 1-word islands (e.g. a brand name) into neighbours only when they are digits;
// real foreign words must keep their own voice, so we keep them.
function mergeTiny(segs) {
  const out = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && last.lang === s.lang) last.text += ' ' + s.text;
    else out.push({ ...s });
  }
  return out;
}

function normalizeSegments(say, fallbackLang = 'ru') {
  if (!say) return [];
  if (typeof say === 'string') return segmentByScript(say, fallbackLang);
  if (!Array.isArray(say)) return [];
  const out = [];
  for (const s of say) {
    if (!s) continue;
    const text = String(typeof s === 'string' ? s : s.text || '').trim();
    if (!text) continue;
    let lang = typeof s === 'object' && s.lang ? String(s.lang).toLowerCase().slice(0, 2) : null;
    if (lang !== 'ru' && lang !== 'en') lang = detectLang(text, fallbackLang);
    // RU and EN use different alphabets, so a quoted English phrase inside a segment
    // labelled "ru" is split off and gets the English voice (important for pronunciation).
    out.push(...segmentByScript(text, lang));
  }
  return mergeTiny(out);
}

module.exports = { detectLang, segmentByScript, normalizeSegments };
