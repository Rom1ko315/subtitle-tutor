const test = require('node:test');
const assert = require('node:assert/strict');
const { createCueTrack, cueIndex, neighbours, markNeighbours, mergeCueLines } = require('../../extension/lib/cues.js');

const lines = [
  { start: 1, end: 3.5, text: 'First' },
  { start: 4, end: 6, text: 'Second' },
  { start: 8, end: 10, text: 'Third' },
];
const track = createCueTrack(lines);

test('selects by video time with inclusive early and late tolerances', () => {
  for (const [time, index] of [[0, -1], [0.899, -1], [.9, 0], [3.75, 0], [3.8, -1],
    [3.9, 1], [6.25, 1], [6.251, -1], [9, 2], [11, -1], [NaN, -1]]) {
    assert.equal(cueIndex(track, time), index, 'time ' + time);
  }
});

test('uses the new time after a seek backwards or forwards', () => {
  assert.deepEqual([2, 8.5, 1.1, 5, 7, 9.5, 0].map((t) => cueIndex(track, t)), [0, 2, 0, 1, -1, 2, -1]);
});

test('prefers the latest overlapping cue and can return to a longer cue', () => {
  const overlap = createCueTrack([
    { start: 1, end: 10 }, { start: 2, end: 3 }, { start: 4, end: 5 }, { start: 6, end: 7 }, { start: 8, end: 9 },
  ]);
  assert.equal(cueIndex(overlap, 8.5), 4);
  assert.equal(cueIndex(overlap, 9.5), 0);
  assert.equal(cueIndex(createCueTrack([{ start: 2 }]), 6.25), 0);
});

test('includes available neighbours and preserves the current cue index in the batch', () => {
  assert.deepEqual(neighbours(lines, 0), { lines: lines.slice(0, 2), index: 0 });
  assert.deepEqual(neighbours(lines, 1), { lines, index: 1 });
  assert.deepEqual(neighbours(lines, 2), { lines: lines.slice(1), index: 1 });
  assert.deepEqual(neighbours(lines, -1), { lines: [], index: -1 });
});

test('merges replayed ASR lines once and keeps timelines sorted', () => {
  assert.deepEqual(mergeCueLines([lines[2], lines[0]], [lines[1], { ...lines[0] }]), lines);
});

test('marks use the displayed cue or the finished and upcoming cues between lines', () => {
  assert.deepEqual(markNeighbours(track, 5), { cue: lines[1], prev: lines[0], next: lines[2] });
  assert.deepEqual(markNeighbours(track, 3.8), { prev: lines[0], next: lines[1] });
  assert.deepEqual(markNeighbours(track, 0), { prev: undefined, next: lines[0] });
  assert.deepEqual(markNeighbours(track, 11), { prev: lines[2], next: undefined });
  assert.deepEqual(markNeighbours(createCueTrack([]), 2), { prev: undefined, next: undefined });
  assert.deepEqual(markNeighbours(track, NaN), {});
});

test('a mark in a gap uses the cue that actually finished last', () => {
  const overlap = [{ start: 1, end: 6 }, { start: 3, end: 4 }, { start: 7, end: 8 }];
  assert.deepEqual(markNeighbours(createCueTrack(overlap), 6.5), { prev: overlap[0], next: overlap[2] });
});

test('a newer line replaces the old version it mostly covers, keeps the rest', () => {
  const { replaceCueLines } = require('../../extension/lib/cues.js');
  const old = [
    { start: 26, end: 29.9, text: 'Before.' },
    { start: 30.2, end: 33, text: 'So what we' },
  ];
  const fresh = [{ start: 30, end: 38, text: 'So what we did was go to the store.' }];
  const merged = replaceCueLines(old, fresh);
  assert.deepEqual(merged.map((l) => l.text), ['Before.', 'So what we did was go to the store.']);
  // without replacing, the stale line starts later and wins at t=31
  const t = createCueTrack(merged);
  assert.equal(merged[cueIndex(t, 31)].text, 'So what we did was go to the store.');
  // a small overlap between neighbours is not a new version
  const near = replaceCueLines(old, [{ start: 29.5, end: 31.5, text: 'Next one.' }]);
  assert.equal(near.length, 3);
  // a replayed line that is already known does not evict anything
  assert.equal(replaceCueLines(merged, merged).length, 2);
});
