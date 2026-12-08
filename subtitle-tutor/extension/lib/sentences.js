// Subtitle sentence timing uses the visible part of each rolling cue.
(() => {
  const EARLY = 0.1;
  const LATE = 0.5;
  const SHORT_GAP = 1.5;
  const PAUSE = 0.8;
  const MAX_SECONDS = 12;
  const MIN_WORDS = 4;
  const CENSOR = /\[\s*_+\s*\]/u;
  const WORD = /\[\s*_+\s*\]|[^\s]*[\p{L}\p{N}][^\s]*/gu;
  const isSpeech = (text) => (/\p{L}/u.test(text) && !/^\[[^\[\]]+\]$/u.test(text)) || CENSOR.test(text);
  const BREAK = />>|[.!?…]+["'»”’)\]}]*(?=\s|$|>>)/gu;
  const ABBREVIATIONS = [
    /(?<![\p{L}\p{N}])(?:e\.\s*g|i\.\s*e|u\.\s*k|mr|mrs|ms|dr|prof|st|sr|jr|vs)\.(?=\s+[\p{L}\p{N}])/giu,
    /(?<![\p{L}\p{N}])(?:no|ch|approx)\.(?=\s+\p{N})/giu,
    /(?<!\p{L})(?:т\.\s*[екн]|рис|стр|см)\.(?=\s+[\p{L}\p{N}])/giu,
    /(?<!\p{L})(?:[тТ][ыЫ][сС]|[мМ][лЛ](?:[нН]|[рР][дД]))\.(?=\s+[\p{Ll}\p{N}])/gu,
    /(?<!\p{L})(?<!\p{N}\s*)[гГ]\.(?=\s+\p{Lu})|(?<!\p{L})[уУ][лЛ]\.(?=\s+\p{Lu})/gu,
    /\p{N}\s*[гГ]\.(?=\s+\p{Ll})/gu,
    /(?<!\p{L})[тТ]\.\s*[дДпП]\.(?=\s+[\p{Ll}\p{N}])|(?<!\p{L})[тТ]\.(?=\s*[дДпП]\.)|\d\s+[вВ]\.(?=\s+\p{Ll})/gu,
    /(?<!\p{L})[IVXLCDM]+\s+[вВ]\.(?=\s+[\p{L}\p{N}])/gu,
  ];
  const AMBIGUOUS = /(?<!\p{L})(?:u\.\s*s|a\.\s*m|p\.\s*m|etc)\.(?=\s+([\p{L}\p{N}]))/giu;
  const INITIALS = /(?<![\p{L}\p{N}])\p{Lu}\.(?:\s*\p{Lu}\.)*(?=\s+\p{Lu}\p{Ll})/gu;
  const BEFORE_INITIAL = /(?:^\s*|(?:[.!?…]|>>)["'»”’)\]}]*\s*|(?:^|[^\p{L}\p{N}])\p{Lu}[\p{L}\p{M}'’\x2D]*\s+)["'«“‘(\[]*$/u;

  function readPieces(lines) {
    const cues = lines.filter((line) => Number.isFinite(line.start) && typeof line.text === 'string')
      .sort((a, b) => a.start - b.start);
    const timed = [];
    let offset = 0;
    for (let i = 0; i < cues.length;) {
      // Share a visible span among cues that start at the same time.
      const start = cues[i].start;
      const first = i++;
      while (i < cues.length && cues[i].start === start) i++;
      const next = cues[i]?.start;
      const parts = [];
      let end = start;
      let speech = false;
      for (let j = first; j < i; j++) {
        const cue = cues[j];
        const text = cue.text.trim();
        if (isSpeech(text.replace(/>>/g, '').trim())) {
          parts.push(text);
          speech = true;
        } else if (text.includes('>>')) {
          parts.push('>>');
        } else {
          continue;
        }
        end = Math.max(end, Number.isFinite(cue.end) && cue.end > start ? cue.end : next ?? start + 4);
      }
      if (!parts.length) continue;
      const text = parts.join(' ');
      timed.push({ text, start, end: Math.min(end, next ?? end), offset, speech });
      offset += text.length + 1;
    }

    // Scan across cue boundaries so "A." / "B. Smith" remains an abbreviation.
    const transcript = timed.map(({ text }) => text).join('\n');
    const protectedDots = new Set();
    for (const pattern of ABBREVIATIONS) {
      for (const match of transcript.matchAll(pattern)) {
        for (const dot of match[0].matchAll(/\./g)) protectedDots.add(match.index + dot.index);
      }
    }
    for (const match of transcript.matchAll(INITIALS)) {
      if (!match[0].slice(0, -1).includes('.') && !BEFORE_INITIAL.test(transcript.slice(0, match.index))) continue;
      for (const dot of match[0].matchAll(/\./g)) protectedDots.add(match.index + dot.index);
    }
    for (const match of transcript.matchAll(AMBIGUOUS)) {
      for (const dot of match[0].matchAll(/\./g)) protectedDots.add(match.index + dot.index);
      if (/\p{Lu}/u.test(match[1])) protectedDots.delete(match.index + match[0].length - 1);
    }
    const breaks = transcript.matchAll(BREAK);
    let boundary = breaks.next().value;
    const pieces = [];
    const punctuation = [];
    for (const [cue, { text, start, end, offset, speech }] of timed.entries()) {
      let position = 0;
      let atCueStart = true;
      const time = (char) => char === text.length ? end : start + (end - start) * char / text.length;
      const append = (upTo) => {
        const part = text.slice(position, upTo);
        const trimmed = part.trim();
        if (!speech || !trimmed || (/^\[[^\[\]]+\]$/u.test(trimmed) && !CENSOR.test(trimmed))) return;
        const first = atCueStart ? 0 : position + part.length - part.trimStart().length;
        const last = position + part.trimEnd().length;
        pieces.push({ text: trimmed, start: time(first), end: time(last), cue, cut: false });
        atCueStart = false;
      };
      while (boundary && boundary.index < offset + text.length) {
        const mark = boundary[0];
        const index = boundary.index - offset;
        if (!(mark.startsWith('.') && protectedDots.has(boundary.index) && !mark.startsWith('..'))) {
          const previousSize = pieces.length;
          append(mark === '>>' ? index : index + mark.length);
          if (mark === '>>') {
            if (pieces.length) pieces.at(-1).cut = true;
          } else if (pieces.length > previousSize) {
            pieces.at(-1).cut = true;
            punctuation[cue] = true;
          }
          position = index + mark.length;
        }
        boundary = breaks.next().value;
      }
      append(text.length);
    }
    return { pieces, punctuation, timed };
  }

  const timeAt = (piece, char) => char === piece.text.length
    ? piece.end : piece.start + (piece.end - piece.start) * char / piece.text.length;

  // Dense or unusually long individual cues may need a cut inside the cue.
  function fitPiece(piece, maxWords, minWords) {
    const words = [...piece.text.matchAll(WORD)];
    if (words.length <= maxWords && piece.end <= piece.start + MAX_SECONDS) {
      return [{ ...piece, words: words.length }];
    }
    const chunks = [];
    const time = (char) => timeAt(piece, char);
    for (let first = 0; first < words.length;) {
      const start = first === 0 ? 0 : words[first].index;
      const endOf = (word) => piece.text.slice(0, words[word + 1]?.index ?? piece.text.length).trimEnd().length;
      let last = first;
      while (last + 1 < words.length && last + 1 - first < maxWords &&
          time(endOf(last + 1)) <= time(start) + MAX_SECONDS) last++;
      const tail = words.length - last - 1;
      if (tail > 0 && tail < minWords && last - first + 1 >= 2 * minWords - tail) last -= minWords - tail;
      const end = endOf(last);
      chunks.push({
        text: piece.text.slice(start, end).trim(),
        start: time(start),
        end: Math.min(time(end), time(start) + MAX_SECONDS),
        cue: piece.cue,
        words: last - first + 1,
        cut: last === words.length - 1 && piece.cut,
      });
      first = last + 1;
    }
    return chunks;
  }

  function splitPrefix(piece, count, deadline) {
    if (piece.words <= count) return;
    const boundary = [...piece.text.matchAll(WORD)][count].index;
    const text = piece.text.slice(0, boundary).trimEnd();
    const end = timeAt(piece, text.length);
    if (end > deadline) return;
    return [
      { ...piece, text, end, words: count, cut: false },
      { ...piece, text: piece.text.slice(boundary), start: timeAt(piece, boundary), words: piece.words - count },
    ];
  }

  function buildSentences(lines, { lang }) {
    const { pieces, punctuation, timed } = readPieces(lines);
    const punctuatedMaxWords = lang === 'ru' ? 25 : 30;
    const sentences = [];
    let pending = [];
    let words = 0;
    const flush = () => {
      if (!pending.length) return;
      sentences.push({
        start: pending[0].start, end: pending.at(-1).end,
        text: pending.map((part) => part.text).join(' ').replace(/\s+/g, ' '),
      });
      pending = [];
      words = 0;
    };
    for (const piece of pieces) {
      // Check the incoming cue and the three before it.
      const punctuated = punctuation.slice(Math.max(0, piece.cue - 3), piece.cue + 1).includes(true);
      const maxWords = punctuated ? punctuatedMaxWords : Infinity;
      const minWords = punctuated ? 1 : MIN_WORDS;
      for (let part of fitPiece(piece, maxWords, minWords)) {
        const previous = pending.at(-1);
        if (previous && part.cue !== previous.cue &&
            (timed[part.cue].start >= timed[previous.cue].end + PAUSE || (!punctuated && words >= 20))) {
          flush();
        }
        if (pending.length) {
          const deadline = pending[0].start + MAX_SECONDS;
          if (part.end > deadline || words + part.words > maxWords) {
            // Finish a short stretch with words from the next cue when they fit before the cap.
            if (words < minWords) {
              const split = splitPrefix(part, minWords - words, deadline);
              if (split) {
                pending.push(split[0]);
                part = split[1];
              }
            }
            flush();
          }
        }
        pending.push(part);
        words += part.words;
        if (part.cut) flush();
      }
    }
    flush();
    return sentences;
  }

  function firstAfter(sentences, t) {
    let lo = 0;
    let hi = sentences.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (sentences[mid].start <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function sentenceAt(sentences, t) {
    if (!Number.isFinite(t)) return -1;
    const next = firstAfter(sentences, t);
    const previous = sentences[next - 1];
    const upcoming = sentences[next];
    if (previous && t < previous.end) return next - 1;
    if (upcoming && t >= upcoming.start - EARLY) return next;
    if (previous && (t <= previous.end + LATE || (upcoming && upcoming.start <= previous.end + SHORT_GAP))) {
      return next - 1;
    }
    return -1;
  }

  function nextToTranslate(sentences, t, isDone, horizonSec = 60) {
    if (!Number.isFinite(t)) return -1;
    const current = sentenceAt(sentences, t);
    if (current >= 0 && !isDone(current)) return current;
    for (let i = current >= 0 ? current + 1 : firstAfter(sentences, t); i < sentences.length; i++) {
      if (sentences[i].start > t + horizonSec) break;
      if (!isDone(i)) return i;
    }
    return -1;
  }

  const api = { buildSentences, sentenceAt, nextToTranslate };
  globalThis.ST_Sentences = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
