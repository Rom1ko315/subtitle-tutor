'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { compile, pieces, split } = require('../../extension/lib/pool-match.js');

const found = (terms, line) => compile(terms).match(line).map(({ start, end, term }) => [line.slice(start, end), term]);

test('single words and multi-word phrases match case-insensitively', () => {
  assert.deepEqual(found(['Long shot', 'deadline'], 'It was a LONG SHOT before the Deadline.'), [
    ['LONG SHOT', 'Long shot'], ['Deadline', 'deadline'],
  ]);
  assert.deepEqual(found(["I didn't see that coming"], 'Well, I didn’t see that coming!'), [
    ['I didn’t see that coming', "I didn't see that coming"],
  ]);
  // Punctuation between the words of a phrase does not break it; other words do.
  assert.deepEqual(found(['well well'], 'Well, well. Well then well.'), [['Well, well', 'well well']]);
  assert.deepEqual(found(['take off'], 'take your coat off'), []);
});

test('simple English inflection: -s, -es, -ed, -ing, -\'s', () => {
  const terms = ['jump', 'watch', 'tidy', 'love', 'stop', 'plan', 'make', 'friend', 'take off', 'skip'];
  assert.deepEqual(found(terms, 'He jumps, jumped and keeps jumping.').map(([text]) => text), ['jumps', 'jumped', 'jumping']);
  assert.deepEqual(found(terms, 'She watches; he tidies and tidied.').map(([text]) => text), ['watches', 'tidies', 'tidied']);
  assert.deepEqual(found(terms, 'Loved, stopped, planning, making, skipping it.').map(([text]) => text),
    ['Loved', 'stopped', 'planning', 'making', 'skipping']);
  assert.deepEqual(found(terms, "My friend's car, my friend’s dog, friends."), [
    ["friend's", 'friend'], ['friend’s', 'friend'], ['friends', 'friend'],
  ]);
  assert.deepEqual(found(terms, 'The plane is taking off; it takes off.').map(([text]) => text), ['taking off', 'takes off']);
  // Short stems do not produce false matches.
  assert.deepEqual(found(['the', 'be', 'k'], 'Things, bed, king.'), []);
});

test('inflection only for term words of 4+ letters and never for the stoplist', () => {
  // Words of 1-3 letters match only as they are.
  assert.deepEqual(found(['try', 'run', 'use', 'he', 'it', 'new'], "He tries, runs, used it; he's new, it's news.").map(([text]) => text),
    ['He', 'it', 'new']);
  // news, evening, morning, seed, need, feed, indeed are words of their own.
  assert.deepEqual(found(['even', 'morn', 'indee', 'inde'], 'This evening, morning, indeed.'), []);
  assert.deepEqual(found(['evening', 'news', 'need'], 'The evening news: we need it.').map(([text]) => text), ['evening', 'news', 'need']);
});

test('a phrase never crosses sentence punctuation', () => {
  assert.deepEqual(found(['take off'], 'I will take. Off we go!'), []);
  assert.deepEqual(found(['you know'], 'Did you? Know what… you! know'), []);
  assert.deepEqual(found(['come on'], 'Come… on'), []);
  // unless the term itself has the sentence end there
  assert.deepEqual(found(['Wait. What?'], 'Wait. What?!'), [['Wait. What', 'Wait. What?']]);
  assert.deepEqual(found(['you know'], 'You, know, you — know'), [['You, know', 'you know'], ['you — know', 'you know']]);
});

test('the two apostrophes are equal in terms and lines', () => {
  assert.deepEqual(found(['don’t mind'], "I don't mind."), [["don't mind", 'don’t mind']]);
  assert.deepEqual(found(["rock 'n' roll"], 'Rock ’n’ roll!'), [['Rock ’n’ roll', "rock 'n' roll"]]);
});

test('no match inside words, Unicode letters are word characters', () => {
  assert.deepEqual(found(['cat', 'art', 'cafe'], 'Category, start, scatter, caféteria.'), []);
  assert.deepEqual(found(['café'], 'A café, cafés.').map(([text]) => text), ['café', 'cafés']);
  assert.deepEqual(found(['known'], 'well-known, known'), [['known', 'known']]);
  assert.deepEqual(found(['well-known'], 'A well-known fact.'), [['well-known', 'well-known']]);
});

test('overlapping matches: the longest wins, the rest never overlap', () => {
  const terms = ['take', 'take off', 'off the record', 'record'];
  assert.deepEqual(found(terms, 'Take off the record now.'), [['Take', 'take'], ['off the record', 'off the record']]);
  assert.deepEqual(found(['take', 'take off'], 'take off, take'), [['take off', 'take off'], ['take', 'take']]);
  // Two short ones next to a long one in the middle.
  assert.deepEqual(found(['a b', 'b c d', 'd e'], 'a b c d e'), [['b c d', 'b c d']]);
});

test('empty, junk and duplicate terms are ignored; {term} objects are accepted', () => {
  const matcher = compile(['', '  ', '!!', null, 5, { term: 'Fox' }, 'fox', 'FOX!']);
  assert.equal(matcher.size, 1);
  assert.deepEqual(matcher.match('The fox.').map(({ term }) => term), ['Fox']);
  assert.deepEqual(compile([]).match('anything'), []);
  assert.deepEqual(compile(['fox']).match(''), []);
});

test('split covers a range with pool and plain pieces', () => {
  const ranges = [{ start: 4, end: 9 }, { start: 12, end: 15 }];
  assert.deepEqual(split(ranges, 0, 16), [
    { start: 0, end: 4, pool: false }, { start: 4, end: 9, pool: true }, { start: 9, end: 12, pool: false },
    { start: 12, end: 15, pool: true }, { start: 15, end: 16, pool: false },
  ]);
  assert.deepEqual(split(ranges, 6, 8), [{ start: 6, end: 8, pool: true }]);
  assert.deepEqual(split(ranges, 9, 12), [{ start: 9, end: 12, pool: false }]);
  assert.deepEqual(split([], 0, 3), [{ start: 0, end: 3, pool: false }]);
  assert.deepEqual(split(ranges, 3, 3), []);
});

test('pieces cut a word or separator for rendering and name their match', () => {
  const line = 'The brown fox jumps.';
  const ranges = compile(['brown fox', 'jump']).match(line);
  assert.deepEqual(pieces('brown', 4, ranges), [{ text: 'brown', pool: true, match: 0 }]);
  assert.deepEqual(pieces(' ', 9, ranges), [{ text: ' ', pool: true, match: 0 }]);
  assert.deepEqual(pieces(' jumps.', 13, ranges), [
    { text: ' ', pool: false, match: -1 }, { text: 'jumps', pool: true, match: 1 }, { text: '.', pool: false, match: -1 },
  ]);
  assert.deepEqual(pieces('The', 0, []), [{ text: 'The', pool: false, match: -1 }]);
  assert.deepEqual(pieces('', 0, ranges), []);
});

test('performance: 2000 terms x a 20-word line stays under 2 ms on average', () => {
  const words = 'time people way year thing man world life hand part child eye woman place work week case point government company number group problem fact'.split(' ');
  const terms = [];
  for (let i = 0; i < 2000; i++) {
    const a = words[i % words.length] + (i % 7 ? '' : 'x' + i);
    const b = words[(i * 7) % words.length];
    const c = words[(i * 13) % words.length];
    terms.push(i % 3 === 0 ? a : i % 3 === 1 ? a + ' ' + b : `${a} ${b} ${c}`);
  }
  const started = performance.now();
  const matcher = compile(terms);
  const compileMs = performance.now() - started;
  const line = "People don't think the world's problems are a matter of time, but the company's working group keeps trying hands-on fixes.";
  assert.equal(line.split(/\s+/).length, 20);
  for (let i = 0; i < 50; i++) matcher.match(line);
  const runs = 2000;
  const begin = performance.now();
  let total = 0;
  for (let i = 0; i < runs; i++) total += matcher.match(line).length;
  const average = (performance.now() - begin) / runs;
  assert.ok(total > 0);
  console.log(`pool-match: compile 2000 terms ${compileMs.toFixed(2)} ms, match ${(average * 1000).toFixed(1)} µs per 20-word line`);
  assert.ok(average < 2, `average ${average} ms`);
});

test('the content script bundle loads pool-match before content.js; the flags default to pool on, level off', () => {
  const { js } = require('../../extension/manifest.json').content_scripts.find((entry) => entry.js.includes('content.js'));
  assert.ok(js.indexOf('lib/pool-match.js') >= 0 && js.indexOf('lib/pool-match.js') < js.indexOf('content.js'));
  const { features } = require('../config.json');
  assert.equal(features.poolHighlight, true);
  assert.equal(features.levelUnderline, false);
});
