// Locate the selected sentences using offsets, even when the same term appears twice.
(() => {
  const LIMIT = 400;
  const BREAK = /[.!?…]+["'»”’)\]}]*(?=\s|$)/gu;
  // Same idea as lib/sentences.js: dots of common abbreviations do not end a sentence.
  const ABBREVIATIONS = [
    /(?<![\p{L}\p{N}])(?:e\.\s*g|i\.\s*e|mr|mrs|ms|dr|prof|st|sr|jr|vs)\.(?=\s+[\p{L}\p{N}])/giu,
    /(?<!\p{L})(?:т\.\s*[екн]|рис|стр|см)\.(?=\s+[\p{L}\p{N}])/giu,
    /(?<!\p{L})[тТ]\.\s*[дДпП]\.(?=\s+[\p{Ll}\p{N}])|(?<!\p{L})[тТ]\.(?=\s*[дДпП]\.)/gu,
  ];

  const WINDOW = 2000;
  const squeeze = (text) => text.replace(/\s+/gu, ' ');

  // Cut a window around the selection (a block may be a whole book), then collapse layout
  // whitespace in linear time and map the selection offsets into the collapsed text.
  function collapse(raw, start, end) {
    const from = Math.max(0, start - WINDOW);
    const to = Math.min(raw.length, Math.min(end, start + WINDOW) + WINDOW);
    const text = raw.slice(from, to);
    const selEnd = Math.min(end, to) - from;
    return {
      text: squeeze(text),
      start: squeeze(text.slice(0, start - from)).length,
      end: squeeze(text.slice(0, selEnd)).length,
    };
  }

  function sentenceEnds(text) {
    const protectedDots = new Set();
    for (const pattern of ABBREVIATIONS) {
      for (const match of text.matchAll(pattern)) {
        for (const dot of match[0].matchAll(/\./g)) protectedDots.add(match.index + dot.index);
      }
    }
    return [...text.matchAll(BREAK)]
      .filter((match) => !(match[0].startsWith('.') && !match[0].startsWith('..') && protectedDots.has(match.index)))
      .map((match) => match.index + match[0].length);
  }

  const isWordChar = (text, i) => i >= 0 && i < text.length && /\S/u.test(text[i]);

  function readingSentence(raw, rawStart, rawEnd) {
    if (!raw.slice(rawStart, rawEnd).trim()) return '';
    let { text, start, end } = collapse(raw, rawStart, rawEnd);
    while (text[start] === ' ') start++;
    while (end > start && text[end - 1] === ' ') end--;

    // From the sentence holding the first selected char to the end of the one holding the last.
    const ends = sentenceEnds(text);
    let first = ends.filter((position) => position <= start).at(-1) ?? 0;
    let last = ends.find((position) => position >= end) ?? text.length;
    while (text[first] === ' ') first++;
    if (last - first <= LIMIT) return text.slice(first, last).trim();

    // Too long: keep the selection start in view, then trim both edges back to whole words.
    const room = LIMIT - (end - start);
    let left = room > 0 ? Math.max(first, start - Math.floor(room / 2)) : start;
    left = Math.max(first, Math.min(left, last - LIMIT));
    if (left > first && isWordChar(text, left - 1) && isWordChar(text, left)) {
      const space = text.indexOf(' ', left);
      left = space >= 0 && space < start ? space + 1 : text.lastIndexOf(' ', left) + 1;
    }
    let right = Math.min(last, left + LIMIT);
    if (right < last && isWordChar(text, right - 1) && isWordChar(text, right)) {
      const space = text.lastIndexOf(' ', right - 1);
      if (space > left) right = space;
    }
    return text.slice(left, right).trim();
  }

  const reading = { readingSentence };
  globalThis.ST_ReadingSentence = reading;
  if (typeof module !== 'undefined') module.exports = reading;
})();
