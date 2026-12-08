// What the overlay shows per video language: «Оригинал» (the line) and «Перевод» (under it).
// Stored in chrome.storage.local as `display = { en: {orig, trans}, ru: {orig, trans} }`.
(() => {
  const DEFAULT_DISPLAY = Object.freeze({
    en: Object.freeze({ orig: true, trans: false }),
    ru: Object.freeze({ orig: false, trans: false }), // Russian speech needs no line; «Перевод» by choice
  });

  // Anything that is not Russian uses the English set (its translation goes to Russian).
  function displayLang(lang) {
    return /^ru(?:[-_]|$)/i.test(typeof lang === 'string' ? lang.trim() : '') ? 'ru' : 'en';
  }

  function displaySet(stored, lang) {
    const key = displayLang(lang);
    const fallback = DEFAULT_DISPLAY[key];
    const saved = stored && typeof stored === 'object' ? stored[key] : null;
    const pick = (name) => (typeof saved?.[name] === 'boolean' ? saved[name] : fallback[name]);
    return { orig: pick('orig'), trans: pick('trans') };
  }

  function withDisplay(stored, lang, patch) {
    const key = displayLang(lang);
    const next = { ...displaySet(stored, key) };
    for (const name of ['orig', 'trans']) if (typeof patch?.[name] === 'boolean') next[name] = patch[name];
    return { ...(stored && typeof stored === 'object' ? stored : {}), [key]: next };
  }

  const isEmptySet = (set) => !set.orig && !set.trans;

  // While the video language is unknown, either set may start the lines (nothing is painted yet).
  function anySet(stored) {
    const en = displaySet(stored, 'en');
    const ru = displaySet(stored, 'ru');
    return { orig: en.orig || ru.orig, trans: en.trans || ru.trans };
  }

  const known = (lang) => typeof lang === 'string' && !!lang.trim();

  // YouTube audio (en/ru) or the author captions lock the language for the video; recognized lines
  // (Whisper sites) are only followed, so a switched audio track changes it. Never <html lang>.
  function videoLanguage({ audioLang, streamLang, authorLang } = {}) {
    const audio = /^(en|ru)(?:[-_]|$)/i.exec(known(audioLang) ? audioLang.trim() : '');
    if (audio) return { lang: audio[1].toLowerCase(), locked: true };
    if (known(authorLang)) return { lang: displayLang(authorLang), locked: true };
    if (known(streamLang)) return { lang: displayLang(streamLang), locked: false };
    return { lang: null, locked: false };
  }

  const resolveVideoLanguage = (locked, sources) => (locked ? { lang: locked, locked: true } : videoLanguage(sources));

  // Alt+C: the overlay with the chosen set; an empty set only shows a hint.
  function toggleOverlay(running, set) {
    if (running) return { overlay: false, flash: 'flash_subs_off' };
    if (isEmptySet(set)) return { flash: 'flash_choose_display' };
    return { overlay: true, flash: 'flash_subs_on' };
  }

  // Alt+T: flips the stored «Перевод»; with the overlay off it turns the overlay on with the translation.
  // Turning it off when nothing else is shown turns the overlay off instead: no empty set is stored.
  function toggleTranslation(running, set) {
    if (!running) return { overlay: true, trans: true, flash: 'flash_trans_on' };
    if (set.trans && !set.orig) return { overlay: false, flash: 'flash_subs_off' };
    return { trans: !set.trans, flash: set.trans ? 'flash_trans_off' : 'flash_trans_on' };
  }

  // A Russian video is translated into English and vice versa.
  const translationLabelKey = (lang) => (lang === 'ru' ? 's_show_trans_en' : 's_show_trans_ru');

  const api = {
    DEFAULT_DISPLAY, displayLang, displaySet, withDisplay, isEmptySet, anySet, videoLanguage, resolveVideoLanguage,
    toggleOverlay, toggleTranslation, translationLabelKey,
  };
  globalThis.ST_Display = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
