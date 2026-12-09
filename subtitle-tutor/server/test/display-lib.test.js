'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const display = require('../../extension/lib/display.js');

const {
  DEFAULT_DISPLAY, displayLang, displaySet, withDisplay, isEmptySet, videoLanguage, resolveVideoLanguage,
  toggleOverlay, toggleTranslation, translationLabelKey, anySet,
} = display;

test('defaults when nothing is chosen: English shows the original, Russian shows nothing (translation by choice)', () => {
  assert.deepEqual(DEFAULT_DISPLAY, { en: { orig: true, trans: false }, ru: { orig: false, trans: false } });
  assert.deepEqual(displaySet(undefined, 'en'), { orig: true, trans: false });
  assert.deepEqual(displaySet(undefined, 'ru'), { orig: false, trans: false });
  assert.deepEqual(displaySet({}, 'ru'), { orig: false, trans: false });
  // an unknown or missing language uses the English set
  assert.deepEqual(displaySet(null, undefined), { orig: true, trans: false });
  assert.deepEqual(displaySet(null, 'de'), { orig: true, trans: false });
  // garbage in storage falls back field by field
  assert.deepEqual(displaySet({ en: { orig: 'yes', trans: true } }, 'en'), { orig: true, trans: true });
  assert.deepEqual(displaySet({ ru: { orig: true } }, 'ru'), { orig: true, trans: false });
  // the default object is not shared with callers
  displaySet(undefined, 'en').orig = false;
  assert.equal(DEFAULT_DISPLAY.en.orig, true);
});

test('a change is remembered for that language only', () => {
  const stored = withDisplay(undefined, 'ru', { orig: true, trans: true });
  assert.deepEqual(stored, { ru: { orig: true, trans: true } });
  assert.deepEqual(displaySet(stored, 'en'), { orig: true, trans: false });
  const next = withDisplay(stored, 'en', { trans: true, extra: 1, orig: 'no' });
  assert.deepEqual(next, { ru: { orig: true, trans: true }, en: { orig: true, trans: true } });
  assert.deepEqual(stored, { ru: { orig: true, trans: true } }, 'the input is not mutated');
  assert.equal(isEmptySet({ orig: false, trans: false }), true);
  assert.equal(isEmptySet({ orig: false, trans: true }), false);
});

test('language names map to the two sets', () => {
  assert.equal(displayLang('ru'), 'ru');
  assert.equal(displayLang('ru-RU'), 'ru');
  assert.equal(displayLang('RU'), 'ru');
  assert.equal(displayLang('en-US'), 'en');
  assert.equal(displayLang('de'), 'en');
  assert.equal(displayLang(''), 'en');
  assert.equal(translationLabelKey('en'), 's_show_trans_ru');
  assert.equal(translationLabelKey('ru'), 's_show_trans_en');
  assert.equal(translationLabelKey(null), 's_show_trans_ru');
});

test('video language: YouTube audio or author captions lock it; recognized lines are followed, not locked', () => {
  assert.deepEqual(videoLanguage({ audioLang: 'ru', streamLang: 'en', authorLang: 'en' }), { lang: 'ru', locked: true });
  assert.deepEqual(videoLanguage({ audioLang: 'en-US', streamLang: 'ru' }), { lang: 'en', locked: true });
  assert.deepEqual(videoLanguage({ audioLang: 'de', authorLang: 'en', streamLang: 'ru' }), { lang: 'en', locked: true });
  assert.deepEqual(videoLanguage({ audioLang: 'de', streamLang: 'ru' }), { lang: 'ru', locked: false });
  assert.deepEqual(videoLanguage({ streamLang: 'de' }), { lang: 'en', locked: false });
  assert.deepEqual(videoLanguage({ audioLang: 'de' }), { lang: null, locked: false });
  assert.deepEqual(videoLanguage({}), { lang: null, locked: false });
  assert.deepEqual(videoLanguage(), { lang: null, locked: false });
});

test('a locked language stays; a followed one changes with the recognized lines', () => {
  assert.deepEqual(resolveVideoLanguage(null, {}), { lang: null, locked: false });
  assert.deepEqual(resolveVideoLanguage(null, { streamLang: 'ru' }), { lang: 'ru', locked: false });
  assert.deepEqual(resolveVideoLanguage(null, { streamLang: 'en' }), { lang: 'en', locked: false });
  assert.deepEqual(resolveVideoLanguage('ru', { audioLang: 'en', streamLang: 'en' }), { lang: 'ru', locked: true });
  assert.deepEqual(resolveVideoLanguage('en', { audioLang: 'ru' }), { lang: 'en', locked: true });
});

test('while the language is unknown either set may start the lines', () => {
  assert.deepEqual(anySet(undefined), { orig: true, trans: false });
  assert.deepEqual(anySet({ en: { orig: false, trans: false } }), { orig: false, trans: false });
  assert.deepEqual(anySet({ en: { orig: false, trans: false }, ru: { orig: false, trans: true } }), { orig: false, trans: true });
});

test('Alt+C toggles the overlay with the chosen set; an empty set only asks to choose', () => {
  assert.deepEqual(toggleOverlay(false, { orig: true, trans: false }), { overlay: true, flash: 'flash_subs_on' });
  assert.deepEqual(toggleOverlay(false, { orig: false, trans: true }), { overlay: true, flash: 'flash_subs_on' });
  assert.deepEqual(toggleOverlay(true, { orig: true, trans: true }), { overlay: false, flash: 'flash_subs_off' });
  assert.deepEqual(toggleOverlay(false, { orig: false, trans: false }), { flash: 'flash_choose_display' });
});

test('Alt+T flips the stored «Перевод»; with the overlay off it turns the overlay on with the translation', () => {
  assert.deepEqual(toggleTranslation(true, { orig: true, trans: false }), { trans: true, flash: 'flash_trans_on' });
  assert.deepEqual(toggleTranslation(true, { orig: true, trans: true }), { trans: false, flash: 'flash_trans_off' });
  // turning «Перевод» off would leave nothing: the overlay goes off and the stored set stays
  assert.deepEqual(toggleTranslation(true, { orig: false, trans: true }), { overlay: false, flash: 'flash_subs_off' });
  assert.deepEqual(toggleTranslation(false, { orig: true, trans: false }), { overlay: true, trans: true, flash: 'flash_trans_on' });
  assert.deepEqual(toggleTranslation(false, { orig: false, trans: true }), { overlay: true, trans: true, flash: 'flash_trans_on' });
  assert.deepEqual(toggleTranslation(false, { orig: false, trans: false }), { overlay: true, trans: true, flash: 'flash_trans_on' });
});

test('the content script bundle loads display.js before content.js and the worker imports it', () => {
  const { js } = require('../../extension/manifest.json').content_scripts.find((entry) => entry.js.includes('content.js'));
  assert.ok(js.indexOf('lib/display.js') >= 0 && js.indexOf('lib/display.js') < js.indexOf('content.js'));
  const worker = require('node:fs').readFileSync(require.resolve('../../extension/background.js'), 'utf8');
  assert.match(worker, /importScripts\([^)]*'lib\/display\.js'/);
});

// ---------------- auto-start by language (L1) ----------------
const { AUTO_LANGS, autoLang, autoStartReason, rememberChoice, migrateAutoLangs, clearOldOffs } = display;
const UC = (n) => 'UC' + String(n).repeat(22);
const reason = (channel, channels, lang, langs) => autoStartReason({ channel, channels, lang, langs });

test('auto-start languages: English only; the audio language maps to en / ru / other / null', () => {
  assert.deepEqual([...AUTO_LANGS], ['en']);
  assert.equal(autoLang('en'), 'en');
  assert.equal(autoLang('en-US'), 'en');
  assert.equal(autoLang('EN_gb'), 'en');
  assert.equal(autoLang('ru'), 'ru');
  assert.equal(autoLang('ru-RU'), 'ru');
  assert.equal(autoLang('ja'), 'other');
  assert.equal(autoLang('eng'), 'other');
  assert.equal(autoLang(''), null);
  assert.equal(autoLang('  '), null);
  assert.equal(autoLang(undefined), null);
  assert.equal(autoLang(null), null);
});

test('nothing stored: nothing starts by itself', () => {
  assert.equal(reason('A', {}, 'en', {}), '');
  assert.equal(reason('A', undefined, 'en', undefined), '');
  assert.equal(reason('', {}, 'en', { en: true }), '');
});

test('«on» on an English video of channel A starts English videos of any channel; an exception wins', () => {
  let stored = rememberChoice({ channels: {}, langs: {} }, { channel: 'A', on: true, lang: 'en' });
  assert.deepEqual(stored, { channels: { A: true }, langs: { en: true } });
  assert.equal(reason('A', stored.channels, 'en', stored.langs), 'channel');
  assert.equal(reason('B', stored.channels, 'en', stored.langs), 'lang');
  for (const lang of ['ru', 'other', null]) assert.equal(reason('B', stored.channels, lang, stored.langs), '', String(lang));
  assert.equal(reason('', stored.channels, 'en', stored.langs), '', 'the channel is not known yet');
  // «off» on B: B becomes an exception, English stays
  stored = rememberChoice(stored, { channel: 'B', on: false, lang: 'en' });
  assert.deepEqual(stored, { channels: { A: true, B: false }, langs: { en: true } });
  assert.equal(reason('B', stored.channels, 'en', stored.langs), '');
  assert.equal(reason('C', stored.channels, 'en', stored.langs), 'lang');
  // «on» on B again lifts the exception
  stored = rememberChoice(stored, { channel: 'B', on: true, lang: 'en' });
  assert.deepEqual(stored.channels, { A: true, B: true });
  assert.equal(reason('B', stored.channels, 'en', stored.langs), 'channel');
});

test('a channel turned on starts it in any language', () => {
  assert.equal(reason('A', { A: true }, 'ru', {}), 'channel');
  assert.equal(reason('A', { A: true }, null, {}), 'channel');
  assert.equal(reason('A', { A: false }, 'en', { en: true }), '');
});

test('«on» on a Russian video remembers only the channel; another Russian channel does not start', () => {
  const stored = rememberChoice({ channels: {}, langs: { en: true } }, { channel: 'R1', on: true, lang: 'ru' });
  assert.deepEqual(stored, { channels: { R1: true }, langs: { en: true } });
  assert.equal(reason('R2', stored.channels, 'ru', stored.langs), '');
  assert.equal(reason('R1', stored.channels, 'ru', stored.langs), 'channel');
  // a stored Russian language does nothing while Russian is not an auto-start language
  assert.equal(reason('R2', {}, 'ru', { ru: true }), '');
  // «off» never writes a language
  assert.deepEqual(rememberChoice({ channels: {}, langs: {} }, { channel: 'B', on: false, lang: 'en' }).langs, {});
  assert.deepEqual(rememberChoice({ channels: {}, langs: { en: true } }, { channel: 'B', on: false, lang: 'en' }).langs, { en: true });
});

test('sites: the host decides, the language never does', () => {
  assert.equal(reason('example.com', { 'example.com': true }, null, {}), 'channel');
  assert.equal(reason('example.com', {}, null, { en: true }), '');
  const stored = rememberChoice({ channels: {}, langs: {} }, { channel: 'example.com', on: true, lang: null });
  assert.deepEqual(stored, { channels: { 'example.com': true }, langs: {} });
});

test('inherited keys and unknown languages never count', () => {
  assert.equal(reason('constructor', {}, null, {}), '');
  assert.equal(reason('__proto__', {}, null, {}), '');
  assert.equal(reason('toString', {}, 'en', {}), '');
  assert.equal(reason('B', {}, 'constructor', { en: true }), '');
  assert.equal(reason('B', {}, 'de', { en: true, de: true }), '');
  assert.equal(reason('B', {}, 'en', { en: 'yes' }), '');
  assert.equal(reason('B', 'garbage', 'en', 'garbage'), '');
  const stored = rememberChoice({ channels: {}, langs: {} }, { channel: 'B', on: true, lang: 'constructor' });
  assert.deepEqual(stored.langs, {});
  const de = rememberChoice({ channels: {}, langs: {} }, { channel: 'B', on: true, lang: 'de' });
  assert.deepEqual(de.langs, {});
  const proto = rememberChoice({ channels: {}, langs: {} }, { channel: '__proto__', on: true, lang: null });
  assert.equal(Object.hasOwn(proto.channels, '__proto__'), true);
  assert.equal(reason('__proto__', proto.channels, null, {}), 'channel');
  assert.equal(reason('other', proto.channels, null, {}), '', 'the prototype is not changed');
});

test('rememberChoice does not change its input', () => {
  const channels = { A: true };
  const langs = {};
  rememberChoice({ channels, langs }, { channel: 'B', on: true, lang: 'en' });
  assert.deepEqual(channels, { A: true });
  assert.deepEqual(langs, {});
});

test('migration: a channel turned on before means English; only hosts or only «off» mean nothing; done once', () => {
  assert.deepEqual(migrateAutoLangs({ [UC(1)]: true, 'example.com': true }, undefined), { en: true });
  assert.deepEqual(migrateAutoLangs({ [UC(1)]: false, [UC(2)]: true }, undefined), { en: true });
  assert.deepEqual(migrateAutoLangs({ 'example.com': true }, undefined), {});
  assert.deepEqual(migrateAutoLangs({ [UC(1)]: false }, undefined), {});
  assert.deepEqual(migrateAutoLangs({ UCshort: true }, undefined), {});
  assert.deepEqual(migrateAutoLangs(undefined, undefined), {});
  assert.equal(migrateAutoLangs({ [UC(1)]: true }, {}), null);
  assert.equal(migrateAutoLangs({ [UC(1)]: true }, { en: false }), null);
});

test('clearOldOffs moves old YouTube «off» entries to a backup once; hosts and «on» stay', () => {
  const done = clearOldOffs({ [UC(1)]: false, [UC(2)]: true, 'rezka-ua.org': false, '127.0.0.1': false, UCshort: false }, undefined);
  assert.deepEqual(done.channels, { [UC(2)]: true, 'rezka-ua.org': false, '127.0.0.1': false, UCshort: false });
  assert.deepEqual(done.backup, { [UC(1)]: false });
  assert.equal(clearOldOffs({ [UC(1)]: false }, {}), null, 'already done');
  assert.equal(clearOldOffs({ [UC(1)]: false }, { [UC(3)]: false }), null);
  assert.deepEqual(clearOldOffs({ [UC(1)]: true }, undefined), { channels: { [UC(1)]: true }, backup: {} });
  assert.deepEqual(clearOldOffs(undefined, undefined), { channels: {}, backup: {} });
});

test('clearOldOffs is safe with __proto__ / constructor keys and does not change its input', () => {
  const channels = JSON.parse('{"__proto__": false, "constructor": false, "toString": true}');
  const copy = JSON.stringify(channels);
  const done = clearOldOffs(channels, undefined);
  assert.equal(JSON.stringify(channels), copy);
  assert.deepEqual(Object.keys(done.channels).sort(), ['__proto__', 'constructor', 'toString']);
  assert.deepEqual(done.backup, {});
  assert.equal(Object.getPrototypeOf(done.channels), Object.prototype);
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
});
