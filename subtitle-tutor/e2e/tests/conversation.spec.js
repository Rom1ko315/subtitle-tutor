const { expect } = require('@playwright/test');
const { openVideo, test } = require('./helpers');

// Runs in the panel page: the microphone is a tone that window.fakeVoice(ms) switches on for ms.
function fakeMicrophone() {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator();
    tone.frequency.value = 220;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const out = ctx.createMediaStreamDestination();
    tone.connect(gain).connect(out);
    tone.start();
    window.fakeVoice = (ms) => {
      void ctx.resume();
      gain.gain.value = 0.5;
      setTimeout(() => { gain.gain.value = 0; }, ms);
    };
    return out.stream;
  };
}

const panelUrl = (extension) => 'chrome-extension://' + extension.extId + '/sidepanel.html';
const bodies = (fakeServer, path) => fakeServer.requests.filter((r) => r.path === path).map((r) => r.body);

async function setSettings(extension, patch) {
  await extension.sw.evaluate(async (patch) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, ...patch } });
  }, patch);
}

test('«Разговор»: recognized speech waits in the field, the history lives only in the open panel', async ({ extension, fakeServer }) => {
  fakeServer.setTranscript('I think the captain was wrong');
  fakeServer.setConversationReplies(['Why do you think so?', 'Fair enough. What would you do?', 'Hello again.']);
  await setSettings(extension, { micMode: 'handsfree' });
  const panel = await extension.context.newPage();
  await panel.addInitScript(fakeMicrophone);
  await panel.goto(panelUrl(extension));
  await expect(panel.locator('#convBar')).toBeHidden();

  // Ordinary chat: hands-free speech is sent to the legacy /chat by itself, as before.
  await expect.poll(() => panel.evaluate(() => typeof window.fakeVoice)).toBe('function');
  await panel.evaluate(() => window.fakeVoice(1200));
  await expect.poll(() => bodies(fakeServer, '/chat').map((b) => b.message), { timeout: 15_000 }).toEqual(['I think the captain was wrong']);
  await expect(panel.locator('#text')).toHaveValue('');
  await panel.waitForTimeout(1500); // the VAD settles before the next utterance

  await panel.locator('#btnConv').click();
  await expect(panel.locator('#convBar')).toBeVisible();
  await expect(panel.locator('#convSpeak')).toBeChecked();
  await expect(panel.locator('#convSceneLabel')).toHaveText('из сцены (последняя метка)');
  await expect(panel.locator('#text')).toHaveAttribute('placeholder', 'Скажи или напиши по-английски; Enter — отправить');
  await expect(panel.locator('#btnConv')).toHaveAttribute('title', /заканчивает разговор/);
  await expect(panel.locator('#convHint')).toBeHidden();

  // «Разговор», hands-free: the recognized text lands in the field and is not sent by itself.
  await panel.evaluate(() => window.fakeVoice(1200));
  await expect(panel.locator('#text')).toHaveValue('I think the captain was wrong', { timeout: 15_000 });
  expect(bodies(fakeServer, '/transcribe')).toHaveLength(2);
  await expect(panel.locator('#convHint')).toHaveText('Проверь и нажми Enter');
  await expect(panel.locator('#btnSend')).toHaveClass(/ready/);
  await panel.waitForTimeout(1500);
  expect(bodies(fakeServer, '/conversation')).toHaveLength(0);
  expect(bodies(fakeServer, '/chat')).toHaveLength(1);
  // Edited away: the hint goes.
  await panel.locator('#text').fill('');
  await expect(panel.locator('#convHint')).toBeHidden();
  await expect(panel.locator('#btnSend')).not.toHaveClass(/ready/);

  // The owner edits and sends; the reply is shown and spoken with the English voice.
  await panel.locator('#text').fill('I think the captain was right');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#chat .msg.assistant .body')).toHaveText(['Why do you think so?']);
  await expect(panel.locator('#chat .msg.user .body')).toHaveText(['I think the captain was right']);
  expect(bodies(fakeServer, '/conversation')).toEqual([{ message: 'I think the captain was right', history: [] }]);
  await expect.poll(() => bodies(fakeServer, '/tts').map((b) => b.segments)).toEqual([[{ lang: 'en', text: 'Why do you think so?' }]]);

  // «из сцены»: the latest video mark; the history goes with the next turn. Voice off: nothing spoken.
  await panel.locator('#convScene').check();
  await panel.locator('#convSpeak').uncheck();
  await panel.locator('#text').fill('He left them behind.');
  await panel.locator('#btnSend').click();
  await expect(panel.locator('#chat .msg.assistant .body')).toHaveText(['Why do you think so?', 'Fair enough. What would you do?']);
  expect(bodies(fakeServer, '/conversation')[1]).toEqual({
    message: 'He left them behind.', scene: true,
    history: [{ role: 'user', text: 'I think the captain was right' }, { role: 'assistant', text: 'Why do you think so?' }],
  });
  await panel.waitForTimeout(500);
  expect(bodies(fakeServer, '/tts')).toHaveLength(1);
  expect(bodies(fakeServer, '/chat')).toHaveLength(1);

  // Nothing of the conversation is stored anywhere.
  const stored = await extension.sw.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]));
  expect(stored).not.toContain('captain was right');
  expect(stored).not.toContain('Fair enough');
  expect(await panel.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('captain was right');

  // A second 💬 with turns on screen leaves the mode (ends the conversation), no silent restart.
  await panel.locator('#btnConv').click();
  await expect(panel.locator('#convBar')).toBeHidden();
  await expect(panel.locator('#chat')).not.toContainText('Fair enough');

  // Closing the panel ends it too: after reopening nothing is left and the history starts empty.
  await panel.reload();
  await panel.locator('#btnConv').click();
  await expect(panel.locator('#chat .msg')).toHaveCount(0);
  await expect(panel.locator('#convScene')).not.toBeChecked();
  await panel.locator('#text').fill('Hi');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#chat .msg.assistant .body')).toHaveText(['Hello again.']);
  expect(bodies(fakeServer, '/conversation')[2]).toEqual({ message: 'Hi', history: [] });
});

test('«Разговор»: speech that started in the conversation is never sent after ✕ during recognition', async ({ extension, fakeServer }) => {
  fakeServer.setTranscript('I think the captain was wrong', 2500);
  await setSettings(extension, { micMode: 'handsfree' });
  const panel = await extension.context.newPage();
  await panel.addInitScript(fakeMicrophone);
  await panel.goto(panelUrl(extension));
  await panel.locator('#btnConv').click();
  await expect.poll(() => panel.evaluate(() => typeof window.fakeVoice)).toBe('function');
  await panel.evaluate(() => window.fakeVoice(1200));
  await expect.poll(() => fakeServer.requests.filter((r) => r.path === '/transcribe').length, { timeout: 15_000 }).toBe(1);
  await panel.locator('#convEnd').click();
  await expect(panel.locator('#text')).toHaveValue('I think the captain was wrong', { timeout: 10_000 });
  await panel.waitForTimeout(1000);
  expect(bodies(fakeServer, '/chat')).toHaveLength(0);
  expect(bodies(fakeServer, '/conversation')).toHaveLength(0);
});

test('«Разговор»: ✕ during a pending reply stops it; a failed turn goes back to the field with a conversation notice', async ({ extension, fakeServer }) => {
  fakeServer.setConversationReplies([{ reply: 'Too late.', delay: 2500 }, { status: 503, body: { error: 'local_unavailable', reason: 'down' } }, 'Back again.']);
  const panel = await extension.context.newPage();
  await panel.goto(panelUrl(extension));
  await panel.locator('#btnConv').click();
  await panel.locator('#text').fill('Is anyone there?');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#activityText')).toHaveText('Думаю');
  await panel.locator('#convEnd').click();
  await expect(panel.locator('#activityText')).toHaveText('Готов');
  await expect.poll(() => fakeServer.requests.find((r) => r.path === '/conversation')?.aborted).toBe(true);
  await panel.waitForTimeout(3000);
  await expect(panel.locator('#chat .msg.assistant')).toHaveCount(0);
  expect(bodies(fakeServer, '/tts')).toHaveLength(0);

  // The local model is down: the text comes back, the notice speaks about the conversation, not translation.
  await panel.locator('#btnConv').click();
  await panel.locator('#text').fill('Second try.');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#text')).toHaveValue('Second try.');
  await expect(panel.locator('#banners')).toContainText('Модель недоступна — попробуй ещё раз');
  await expect(panel.locator('#banners')).not.toContainText('перевод');
  await expect(panel.locator('#chat .msg.user')).toHaveCount(0);
  await expect(panel.locator('#activityText')).toHaveText('Готов');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#chat .msg.assistant .body')).toHaveText(['Back again.']);
  await expect(panel.locator('#banners')).not.toContainText('Модель недоступна');
  expect(bodies(fakeServer, '/conversation').at(-1)).toEqual({ message: 'Second try.', history: [] });
});

test('«Разговор» from a review item talks about that mark', async ({ extension, fakeServer }) => {
  fakeServer.setReviewReply({
    id: 4, created_at: new Date().toISOString(), ms: 300,
    items: [{ mark_id: 7, kind: 'meaning', term: 'that ship has sailed', meaning: 'Поздно.', example: '', line: 'Honestly, that ship has sailed.', next: '', url: 'https://example.com/v', t: 4, title: 'Test video' }],
    blind: [], recommendations: [],
  });
  fakeServer.setConversationReplies(['Did it, though?']);
  const panel = await extension.context.newPage();
  await panel.goto(panelUrl(extension));
  await panel.locator('#btnReview').click();
  await panel.locator('#review .review-item .review-talk').click();
  await expect(panel.locator('#review')).toBeHidden();
  await expect(panel.locator('#convBar')).toBeVisible();
  await expect(panel.locator('#convScene')).toBeChecked();
  await expect(panel.locator('#convSceneLabel')).toContainText('Honestly, that ship has sailed.');
  await expect(panel.locator('#text')).toBeFocused();
  // The scene line is shown in the conversation view (local only).
  await expect(panel.locator('#chat .msg.system')).toContainText(['Honestly, that ship has sailed.']);
  await panel.locator('#text').fill('I disagree with him.');
  await panel.locator('#text').press('Enter');
  await expect(panel.locator('#chat .msg.assistant .body')).toHaveText(['Did it, though?']);
  expect(bodies(fakeServer, '/conversation')).toEqual([{ message: 'I disagree with him.', history: [], markId: 7 }]);
});

test('«Повторы»: on request only; ▶ starts the repeat and opens the video without the channel auto-start, once', async ({ extension, staticServer, fakeServer }) => {
  const url = staticServer.url + '/video.html';
  fakeServer.setRepeats({
    candidates: [{ videoId: '127.0.0.1:abc', title: 'Test video', url, firstT: 35, marks: 3 }],
    journal: ['Test video: было 3 метки → стало 1 метка'],
  });
  await extension.sw.evaluate(() => chrome.storage.local.set({ subsByChannel: { '127.0.0.1': true } }));
  const panel = await extension.context.newPage();
  await panel.goto(panelUrl(extension));
  await panel.locator('#btnSettings').click();
  await panel.waitForTimeout(500);
  expect(bodies(fakeServer, '/repeat/candidates')).toHaveLength(0);
  await panel.locator('#repeatList summary').click();
  const row = panel.locator('#repeatItems .repeat-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Test video');
  await expect(row).not.toContainText('3'); // no counters

  const pages = [];
  extension.context.on('page', (opened) => pages.push(opened));
  await row.locator('.repeat-open').dblclick(); // a double click opens one tab and starts one repeat
  await expect.poll(() => pages.length).toBe(1);
  const page = pages[0];
  await panel.waitForTimeout(1000);
  expect(pages).toHaveLength(1);
  expect(bodies(fakeServer, '/repeat/start')).toEqual([{ videoId: '127.0.0.1:abc' }]);
  expect(page.url()).toBe(url);
  await page.evaluate(() => window.videoReady);
  await expect.poll(() => extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    return tab ? (await chrome.tabs.sendMessage(tab.id, { type: 'cmd', cmd: 'state' }, { frameId: 0 }))?.ok : false;
  }, url).catch(() => false)).toBe(true);
  await page.locator('video').evaluate((v) => {
    v.muted = true;
    return v.play();
  });
  await page.waitForTimeout(3000);
  expect(bodies(fakeServer, '/stream/push')).toHaveLength(0);
  // The channel preference stays as it was.
  expect(await extension.sw.evaluate(async () => (await chrome.storage.local.get('subsByChannel')).subsByChannel))
    .toEqual({ '127.0.0.1': true });

  // Once: the next ordinary visit starts the subtitles of the channel again.
  await openVideo(extension, url);
  await expect.poll(() => bodies(fakeServer, '/stream/push').length).toBeGreaterThan(0);
  extension.context.removeAllListeners('page');

  // «Мой прогресс» shows the repeat line with bare numbers.
  await panel.bringToFront();
  await panel.locator('#btnCloseSettings').click();
  await panel.locator('#btnProgress').click();
  await expect(panel.locator('#progress .repeat-line')).toHaveText(['Test video: было 3 метки → стало 1 метка']);
});
