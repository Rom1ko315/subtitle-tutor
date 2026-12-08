const test = require('node:test');
const assert = require('node:assert/strict');
const { sceneStart, sceneUrl, sameVideo } = require('../../extension/lib/scene.js');

test('a scene starts 3 s before the mark, never before 0', () => {
  assert.equal(sceneStart(12.5), 9.5);
  assert.equal(sceneStart(1), 0);
  assert.equal(sceneStart(null), null);
  assert.equal(sceneStart(Number.NaN), null);
});

test('a new YouTube tab starts at the scene; other sites open the url only', () => {
  assert.equal(sceneUrl('https://www.youtube.com/watch?v=a1b2c3d4e5f&t=99s', 64.8), 'https://www.youtube.com/watch?v=a1b2c3d4e5f&t=61s');
  assert.equal(sceneUrl('https://youtu.be/a1b2c3d4e5f', 2), 'https://youtu.be/a1b2c3d4e5f?t=0s');
  assert.equal(sceneUrl('https://www.youtube.com/watch?v=a1b2c3d4e5f', null), 'https://www.youtube.com/watch?v=a1b2c3d4e5f');
  assert.equal(sceneUrl('https://example.com/show?ep=2#x', 40), 'https://example.com/show?ep=2#x');
  assert.equal(sceneUrl('javascript:alert(1)', 4), null);
  assert.equal(sceneUrl('not a url', 4), null);
});

test('the same video is recognized across URL variants', () => {
  assert.equal(sameVideo('https://www.youtube.com/watch?v=a1b2c3d4e5f&t=10s', 'https://youtu.be/a1b2c3d4e5f'), true);
  assert.equal(sameVideo('https://www.youtube.com/watch?v=a1b2c3d4e5f', 'https://www.youtube.com/watch?v=zzzzzzzzzzz'), false);
  assert.equal(sameVideo('http://127.0.0.1:5000/video.html?utm_source=x', 'http://127.0.0.1:5000/video.html'), true);
  assert.equal(sameVideo('chrome://newtab/', 'not a url'), false);
});

test('a local-file player mark reopens its own player page and matches the open player tab by file hash', () => {
  const playerUrl = 'chrome-extension://kpamggeaafblehkjokfphbglobgbgbgm/player.html';
  const mark = playerUrl + '?h=abc123';
  assert.equal(sceneUrl(mark, 12), null);
  assert.equal(sceneUrl(mark, 12, { playerUrl }), mark);
  assert.equal(sceneUrl('chrome-extension://other/player.html?h=abc123', 12, { playerUrl }), null);
  assert.equal(sameVideo(mark, playerUrl + '?h=abc123&x=1'), true);
  assert.equal(sameVideo(mark, playerUrl + '?h=zzz'), false);
  assert.equal(sameVideo(playerUrl, playerUrl), false);
});

test('a repeat suppresses the subtitle auto-start of its video once, and the note expires', () => {
  const { suppressOnce, takeSuppressed } = require('../../extension/lib/scene.js');
  const now = 1_000_000;
  let notes = suppressOnce(undefined, 'yt:a1b2c3d4e5f', now);
  assert.deepEqual(takeSuppressed(notes, 'yt:zzzzzzzzzzz', now + 1000), { suppressed: false, notes });
  const first = takeSuppressed(notes, 'yt:a1b2c3d4e5f', now + 1000);
  assert.equal(first.suppressed, true);
  assert.deepEqual(first.notes, {});
  assert.equal(takeSuppressed(first.notes, 'yt:a1b2c3d4e5f', now + 2000).suppressed, false);
  // an unopened repeat does not suppress the next ordinary visit
  notes = suppressOnce({}, 'yt:a1b2c3d4e5f', now);
  assert.equal(takeSuppressed(notes, 'yt:a1b2c3d4e5f', now + 10 * 60_000).suppressed, false);
  // expired notes are dropped when a new one is written; bad keys are ignored
  notes = suppressOnce({ old: now - 1 }, 'b', now);
  assert.deepEqual(Object.keys(notes), ['b']);
  assert.deepEqual(suppressOnce({}, '', now), {});
  assert.equal(takeSuppressed(null, 'b', now).suppressed, false);
});
