'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWatchAccumulator, classifyLang, prorateWatchSeconds } = require('../../extension/lib/watch');

for (const [label, inactive] of Object.entries({
  pause: { playing: false },
  mute: { muted: true },
  'volume 0': { volume: 0 },
  'rate 0': { rate: 0 },
})) {
  test(`ignores ${label} and resumes accounting on the next playback interval`, () => {
    const watch = createWatchAccumulator();
    const active = { playing: true, muted: false, volume: 1, rate: 1, visible: true };
    watch.tick({ ...active, nowMs: 0 });
    watch.tick({ ...active, nowMs: 1000 });
    watch.tick({ ...active, ...inactive, nowMs: 2000 });
    watch.tick({ ...active, ...inactive, nowMs: 3000 });
    watch.tick({ ...active, nowMs: 4000 });
    watch.tick({ ...active, nowMs: 5000 });
    assert.equal(watch.drain(), 2);
    assert.equal(watch.drain(), 0);
  });
}

test('ignores a gap over 5 s, and counts wall time at 1.25× including when hidden', () => {
  const watch = createWatchAccumulator();
  const active = { playing: true, muted: false, volume: 1, rate: 1.25, visible: false };
  watch.tick({ ...active, nowMs: 0 });
  watch.tick({ ...active, nowMs: 5000 });
  watch.tick({ ...active, nowMs: 10001 });
  watch.tick({ ...active, nowMs: 11501 });
  assert.equal(watch.drain(), 6.5);
  watch.tick({ ...active, nowMs: 12501 });
  assert.equal(watch.drain(), 1);
});

test('excludes Music and configured channel names and IDs before normalizing languages', () => {
  const cfg = { journal: { excludeChannels: ['music channel', 'UC123'] } };
  assert.equal(classifyLang({ category: 'Music', audioLang: 'en' }), 'excluded');
  assert.equal(classifyLang({ channel: ' Music Channel ', audioLang: 'en' }, cfg), 'excluded');
  assert.equal(classifyLang({ channelId: 'uc123', audioLang: 'en' }, cfg), 'excluded');
  assert.equal(classifyLang({ audioLang: 'EN-us' }), 'en');
  assert.equal(classifyLang({ audioLang: 'pt_BR' }), 'pt');
  assert.equal(classifyLang({ audioLang: null }), 'unknown');
  assert.equal(classifyLang({ audioLang: 'English' }), 'unknown');
});

test('drops a chunk when the tab is currently muted', () => {
  assert.equal(prorateWatchSeconds({ seconds: 8, startedAt: 1000, endedAt: 11000 }, {
    muted: true, lastMuteChangeAt: 0,
  }), 0);
});

test('prorates the seconds after the last tab transition in the chunk when unmuted', () => {
  const item = { seconds: 8, startedAt: 1000, endedAt: 11000 };
  assert.equal(prorateWatchSeconds(item, { muted: false, lastMuteChangeAt: 3500 }), 6);
  assert.equal(prorateWatchSeconds(item, { muted: false, lastMuteChangeAt: 1000 }), 8);
  assert.equal(prorateWatchSeconds(item, { muted: false, lastMuteChangeAt: 11000 }), 0);
});

test('keeps unmuted chunks when timestamps are unavailable or the transition is outside the window', () => {
  const item = { seconds: 8, startedAt: 1000, endedAt: 11000 };
  assert.equal(prorateWatchSeconds(item), 8);
  assert.equal(prorateWatchSeconds(item, { muted: false, lastMuteChangeAt: 999 }), 8);
  assert.equal(prorateWatchSeconds(item, { muted: false, lastMuteChangeAt: 11001 }), 8);
  assert.equal(prorateWatchSeconds({ seconds: 8 }, { muted: false, lastMuteChangeAt: 3500 }), 8);
});
