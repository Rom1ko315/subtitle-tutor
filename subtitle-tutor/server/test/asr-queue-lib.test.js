const test = require('node:test');
const assert = require('node:assert/strict');
const { createAsrQueue } = require('../../extension/lib/asr-queue.js');

test('posts in arrival order with one init per buffer and header version', async () => {
  const posted = [];
  let release;
  const first = new Promise((resolve) => { release = resolve; });
  const queue = createAsrQueue(async (fragment) => {
    posted.push(fragment);
    if (fragment.data === 'a') await first;
  });
  const pushes = [
    { sb: 1, init: 'header', data: 'a' },
    { sb: 1, init: 'header', data: 'b' },
    { sb: 2, init: 'header', data: 'c' },
    { sb: 1, init: null, data: 'd' },
    { sb: 1, init: 'new-header', data: 'e' },
    { sb: 1, init: 'new-header', data: 'f' },
  ].map((fragment) => queue.enqueue(fragment));
  await Promise.resolve();
  assert.deepEqual(posted.map((f) => f.data), ['a']);
  assert.equal(queue.pending, 6);
  release();
  await Promise.all(pushes);
  assert.deepEqual(posted.map((f) => f.data), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(posted.map((f) => f.init), ['header', undefined, 'header', null, 'new-header', undefined]);
  assert.deepEqual(posted.map((f) => f.reuseInit), [undefined, true, undefined, undefined, undefined, true]);
  assert.equal(queue.pending, 0);
});

test('replays the init after status none or a port reconnect', async () => {
  const inits = [];
  const queue = createAsrQueue(async (f) => { inits.push(f.init); });
  const fragment = { sb: 1, init: 'header', data: 'a' };
  await queue.enqueue(fragment);
  await queue.enqueue(fragment);
  queue.reset();
  await queue.enqueue(fragment);
  assert.deepEqual(inits, ['header', undefined, 'header']);
});

test('retry sends an init which was not accepted and does not break the queue', async () => {
  const inits = [];
  const queue = createAsrQueue(async (f) => {
    inits.push(f.init);
    if (inits.length === 1) throw new Error('offline');
  });
  const f = { sb: 5, init: 'header', data: 'a' };
  await assert.rejects(queue.enqueue(f), /offline/);
  await queue.enqueue(f);
  assert.deepEqual(inits, ['header', 'header']);
});

test('a reset during an in-flight push invalidates its init acknowledgement', async () => {
  const inits = [];
  const queue = createAsrQueue(async (f) => { inits.push(f.init); });
  const fragment = { sb: 1, init: 'header', data: 'a' };
  const pushing = queue.enqueue(fragment);
  await Promise.resolve();
  queue.reset();
  await pushing;
  await queue.enqueue(fragment);
  assert.deepEqual(inits, ['header', 'header']);
});

test('stop drains the in-flight push and skips queued audio', async () => {
  const posted = [];
  let release;
  const first = new Promise((resolve) => { release = resolve; });
  const queue = createAsrQueue(async (f) => {
    posted.push(f.data);
    await first;
  });
  const pushing = queue.enqueue({ sb: 1, init: 'header', data: 'in-flight' });
  const queued = queue.enqueue({ sb: 1, init: 'header', data: 'queued' });
  await Promise.resolve();
  const closed = queue.close();
  release();
  await Promise.all([pushing, queued, closed]);
  assert.deepEqual(posted, ['in-flight']);
});
