const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_TURNS, addExchange, requestBody, withVoiceText, repeatStart } = require('../../extension/lib/conversation.js');

test('the panel keeps only the last 12 turns of the conversation', () => {
  assert.equal(MAX_TURNS, 12);
  let history = [];
  for (let i = 0; i < 10; i++) history = addExchange(history, 'q' + i, 'a' + i);
  assert.equal(history.length, 12);
  assert.deepEqual(history.slice(-2), [{ role: 'user', text: 'q9' }, { role: 'assistant', text: 'a9' }]);
  assert.deepEqual(history[0], { role: 'user', text: 'q4' });
  // the input is not changed
  const before = [{ role: 'user', text: 'x' }];
  addExchange(before, 'y', 'z');
  assert.deepEqual(before, [{ role: 'user', text: 'x' }]);
});

test('the request carries the message, the history and the scene choice', () => {
  const history = [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }];
  assert.deepEqual(requestBody(history, 'He was wrong.', null), { message: 'He was wrong.', history });
  assert.deepEqual(requestBody(history, 'He was wrong.', { latest: true }), { message: 'He was wrong.', history, scene: true });
  assert.deepEqual(requestBody([], 'x', { markId: 7, latest: true }), { message: 'x', history: [], markId: 7 });
  const long = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: String(i) }));
  assert.equal(requestBody(long, 'x', null).history.length, 12);
  assert.equal(requestBody(long, 'x', null).history[0].text, '8');
});

test('recognized speech goes into the field after what is already typed', () => {
  assert.equal(withVoiceText('', ' I think he lied. '), 'I think he lied.');
  assert.equal(withVoiceText('Well,', 'I think he lied.'), 'Well, I think he lied.');
  assert.equal(withVoiceText('Well, ', 'no'), 'Well, no');
  assert.equal(withVoiceText('Well', ''), 'Well');
});

test('a repeat opens 30 s before the first mark, never before 0, and needs a url', () => {
  assert.deepEqual(repeatStart({ videoId: 'yt:a1b2c3d4e5f', url: 'https://www.youtube.com/watch?v=a1b2c3d4e5f', firstT: 95.5 }),
    { url: 'https://www.youtube.com/watch?v=a1b2c3d4e5f', t: 65.5 });
  assert.deepEqual(repeatStart({ videoId: 'x', url: 'http://127.0.0.1:5000/video.html', firstT: 4 }), { url: 'http://127.0.0.1:5000/video.html', t: 0 });
  // no url stored: a YouTube id still opens
  assert.deepEqual(repeatStart({ videoId: 'yt:a1b2c3d4e5f', url: '', firstT: 40 }), { url: 'https://www.youtube.com/watch?v=a1b2c3d4e5f', t: 10 });
  assert.equal(repeatStart({ videoId: 'example.com:abc', url: '', firstT: 40 }), null);
  assert.equal(repeatStart({ videoId: 'yt:a1b2c3d4e5f', url: 'https://www.youtube.com/watch?v=a1b2c3d4e5f', firstT: null }), null);
});
