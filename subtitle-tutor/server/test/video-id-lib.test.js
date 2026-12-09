const test = require('node:test');
const assert = require('node:assert/strict');
const { subtitleChannelKey, webVideoId, fileUrlVideoId, differentVideoIds } = require('../../extension/lib/video-id.js');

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

test('capture IDs only conflict when both identify different logical videos', () => {
  const youtube = 'https://youtu.be/' + videoId;
  assert.equal(differentVideoIds('', 'yt:' + videoId), false);
  assert.equal(differentVideoIds('yt:' + videoId, undefined), false);
  assert.equal(differentVideoIds('unknown', 'yt:' + videoId), false);
  assert.equal(differentVideoIds('yt:' + videoId, youtube), false);
  assert.equal(differentVideoIds(youtube, 'yt:different'), true);

  const player = 'chrome-extension://example/player.html';
  const file = 'file:///D:/Video%20library/episode.mp4';
  const provisional = fileUrlVideoId(file);
  const aliases = new Map([[provisional, 'file:abc']]);
  assert.equal(differentVideoIds('player:none', 'file:abc'), false);
  assert.equal(differentVideoIds(player + '?h=abc', 'file:abc'), false);
  assert.equal(differentVideoIds(player + '?h=abc', 'file:def'), true);
  assert.equal(differentVideoIds(file, provisional), false);
  assert.equal(differentVideoIds(provisional, 'file:abc'), false);
  assert.equal(differentVideoIds(file, player + '?h=abc', aliases), false);
  assert.equal(differentVideoIds('file:def', provisional, aliases), true);
  assert.equal(differentVideoIds(file, 'file:///D:/other.mp4'), true);
});

test('the language auto-start rule applies only on www and m YouTube', () => {
  const { isLanguageRuleHost } = require('../../extension/lib/video-id.js');
  assert.equal(isLanguageRuleHost('www.youtube.com'), true);
  assert.equal(isLanguageRuleHost('m.youtube.com'), true);
  for (const host of ['music.youtube.com', 'studio.youtube.com', 'youtube.com', 'www.youtube-nocookie.com', 'youtu.be', 'host.test']) {
    assert.equal(isLanguageRuleHost(host), false, host);
  }
});
