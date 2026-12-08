// Language detection for pages without a two-letter language tag.
(() => {
  const stopwords = new Set((
    'a about after all also am an and are as at be been but by can could did do does for from ' +
    'had has have he her here him his how i if in is it its me more my no not of on one or our ' +
    'out she so some than that the their them then there these they this to up us was we were ' +
    'what when where which who will with would you your'
  ).split(' '));
  const latinLetter = /\p{Script=Latin}/u;
  const cyrillicLetter = /\p{Script=Cyrillic}/u;

  function languageTag(value) {
    if (typeof value !== 'string') return '';
    return /^([a-z]{2})(?:[-_][a-z0-9]+)*$/i.exec(value.trim())?.[1].toLowerCase() || '';
  }

  function detectLanguage(text) {
    const sample = text.slice(0, 5000);
    const letters = sample.match(/\p{L}/gu) || [];
    if (!letters.length) return 'unknown';
    // Mostly Cyrillic text is Russian here: it overrides a declared lang="en".
    const cyrillic = letters.filter((letter) => cyrillicLetter.test(letter)).length;
    if (cyrillic / letters.length > 0.5) return 'ru';
    const latin = letters.filter((letter) => latinLetter.test(letter)).length;
    if (latin / letters.length < 0.8) return 'unknown';

    const words = sample.toLowerCase().match(/\p{L}+/gu) || [];
    const english = words.filter((word) => stopwords.has(word)).length;
    return english >= 2 && english / words.length >= 0.2 ? 'en' : 'unknown';
  }

  const langDetect = { languageTag, detectLanguage };
  globalThis.ST_LangDetect = langDetect;
  if (typeof module !== 'undefined') module.exports = langDetect;
})();
