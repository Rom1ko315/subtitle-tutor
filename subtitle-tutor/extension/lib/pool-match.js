// Pool highlight: finds the user's own pool terms (words and phrases) in a subtitle line.
// Pure; compiled once per term list and run on every new overlay line, so it stays cheap.
(() => {
  // Same word shape as the overlay's word buttons: letters/digits joined by ' ’ or -.
  const WORD = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;
  const VOWEL = /[aeiouy]/;
  const SENTENCE = /[.?!…]/;
  // Words that only look like inflections; they match only as themselves.
  const NOT_INFLECTED = new Set(['news', 'evening', 'morning', 'seed', 'need', 'feed', 'indeed']);
  const MIN_INFLECTED = 4; // shorter term words (he, it, use, run) match only as they are

  const norm = (word) => word.toLowerCase().replace(/’/g, "'").replace(/ё/g, 'е');

  function tokens(text) {
    const out = [];
    WORD.lastIndex = 0;
    for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
      const start = m.index;
      // brk: sentence punctuation between this word and the previous one
      const brk = out.length > 0 && SENTENCE.test(text.slice(out[out.length - 1].end, start));
      out.push({ start, end: start + m[0].length, word: norm(m[0]), brk });
    }
    return out;
  }

  const doubled = (base) => base.length > 2 && base.at(-1) === base.at(-2) && !VOWEL.test(base.at(-1));

  // The word itself plus the bases it may be an inflection of (-'s, -s, -es, -ies, -ed, -ied, -ing).
  function forms(word) {
    const out = [word];
    const n = word.length;
    if (n <= MIN_INFLECTED || NOT_INFLECTED.has(word)) return out;
    if (n > 3 && word.endsWith("'s")) out.push(word.slice(0, -2));
    if (n > 3 && word.endsWith('s') && !word.endsWith('ss') && !word.endsWith("'s")) {
      out.push(word.slice(0, -1));
      if (word.endsWith('es')) out.push(word.slice(0, -2));
      if (n > 4 && word.endsWith('ies')) out.push(word.slice(0, -3) + 'y');
    }
    if (n > 3 && word.endsWith('ed')) {
      const base = word.slice(0, -2);
      if (VOWEL.test(base)) {
        out.push(base, word.slice(0, -1));
        if (doubled(base)) out.push(base.slice(0, -1));
        if (n > 4 && word.endsWith('ied')) out.push(word.slice(0, -3) + 'y');
      }
    }
    if (n > 4 && word.endsWith('ing')) {
      const base = word.slice(0, -3);
      if (VOWEL.test(base)) {
        out.push(base, base + 'e');
        if (doubled(base)) out.push(base.slice(0, -1));
      }
    }
    return out.filter((form, i) => i === 0 || form.length >= MIN_INFLECTED);
  }

  // terms: strings or {term}. Returns { size, match(line) -> [{start, end, term}] } (sorted, non-overlapping).
  function compile(terms) {
    const byFirst = new Map();
    const keys = new Set();
    let size = 0;
    for (const item of terms || []) {
      const term = typeof item === 'string' ? item : typeof item?.term === 'string' ? item.term : null;
      if (!term) continue;
      const parts = tokens(term.normalize('NFC'));
      const words = parts.map((t) => t.word);
      const key = words.join(' ');
      if (!words.length || keys.has(key)) continue;
      keys.add(key);
      size++;
      const list = byFirst.get(words[0]);
      const entry = { words, term, brks: parts.map((t) => t.brk) };
      if (list) list.push(entry);
      else byFirst.set(words[0], [entry]);
    }

    function match(line) {
      if (!size || typeof line !== 'string' || !line) return [];
      const toks = tokens(line);
      const found = [];
      for (const tok of toks) tok.forms = forms(tok.word);
      for (let i = 0; i < toks.length; i++) {
        for (const form of toks[i].forms) {
          const list = byFirst.get(form);
          if (!list) continue;
          for (const { words, term, brks } of list) {
            if (i + words.length > toks.length) continue;
            let ok = true;
            // A phrase does not run across a sentence end unless the term itself has one there.
            for (let j = 1; ok && j < words.length; j++) ok = (!toks[i + j].brk || brks[j]) && toks[i + j].forms.includes(words[j]);
            if (ok) found.push({ from: i, to: i + words.length - 1, term });
          }
        }
      }
      if (!found.length) return [];
      // Longest first (in words, then characters); earlier wins a tie.
      const span = (m) => toks[m.to].end - toks[m.from].start;
      found.sort((a, b) => (b.to - b.from) - (a.to - a.from) || span(b) - span(a) || a.from - b.from);
      const taken = new Uint8Array(toks.length);
      const out = [];
      for (const m of found) {
        let free = true;
        for (let k = m.from; free && k <= m.to; k++) free = !taken[k];
        if (!free) continue;
        taken.fill(1, m.from, m.to + 1);
        out.push({ start: toks[m.from].start, end: toks[m.to].end, term: m.term });
      }
      return out.sort((a, b) => a.start - b.start);
    }

    return { size, match };
  }

  // Pieces of [from, to) marked as inside a match (pool) or not; ranges are sorted and disjoint.
  function split(ranges, from, to) {
    const out = [];
    let at = from;
    for (const { start, end } of ranges) {
      if (end <= at) continue;
      if (start >= to) break;
      if (start > at) out.push({ start: at, end: start, pool: false });
      const stop = Math.min(end, to);
      out.push({ start: Math.max(start, at), end: stop, pool: true });
      at = stop;
    }
    if (at < to) out.push({ start: at, end: to, pool: false });
    return out;
  }

  // Text of a piece of the line that starts at `from`, cut for rendering: {text, pool, match} where
  // match is the index of the range it belongs to (-1 outside matches).
  function pieces(part, from, ranges) {
    if (!ranges.length) return [{ text: part, pool: false, match: -1 }];
    let index = 0;
    return split(ranges, from, from + part.length).map(({ start, end, pool }) => {
      while (pool && ranges[index].end <= start) index++;
      return { text: part.slice(start - from, end - from), pool, match: pool ? index : -1 };
    });
  }

  const api = { compile, split, pieces, forms };
  globalThis.ST_PoolMatch = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
