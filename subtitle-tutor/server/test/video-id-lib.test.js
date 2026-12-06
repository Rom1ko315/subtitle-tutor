const test = require('node:test');
const assert = require('node:assert/strict');
const { subtitleChannelKey, webVideoId } = require('../../extension/lib/video-id.js');

const videoId = 'a1b2c3d4e5f';
const meta = { videoId, channelId: 'UC-example' };

test('YouTube preferences wait for the channel ID of the current video', () => {
  for (const href of [
    'https://www.youtube.com/watch?v=' + videoId,
    'https://m.youtube.com/shorts/' + videoId,
    'https://music.youtube.com/watch?v=' + videoId,
    'https://www.youtube-nocookie.com/embed/' + videoId,
    'https://youtu.be/' + videoId,
  ]) {
    const url = new URL(href);
    const prefs = { [url.hostname]: true, [meta.channelId]: false };
    assert.equal(subtitleChannelKey(url), '');
    assert.equal(prefs[subtitleChannelKey(url)], undefined);
    assert.equal(subtitleChannelKey(url, { ...meta, videoId: 'different' }), '');
    assert.equal(subtitleChannelKey(url, { ...meta, channelId: '' }), '');
    assert.equal(subtitleChannelKey(url, { ...meta, channelId: url.hostname }), '');
    assert.equal(subtitleChannelKey(url, meta), meta.channelId);
    assert.equal(prefs[subtitleChannelKey(url, meta)], false);
    assert.equal(webVideoId(url.href), 'yt:' + videoId);
  }
});

test('ordinary web videos retain hostname preferences and page identity', () => {
  const url = new URL('http://127.0.0.1:8765/video.html?episode=2');
  assert.equal(subtitleChannelKey(url, meta), '127.0.0.1');
  assert.equal(webVideoId(url.href), webVideoId(url.href + '&utm_source=test'));
  assert.notEqual(webVideoId(url.href), webVideoId('http://127.0.0.1:8765/video.html?episode=3'));
});
