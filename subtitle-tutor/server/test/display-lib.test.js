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
