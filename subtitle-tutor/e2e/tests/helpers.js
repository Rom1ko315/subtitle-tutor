const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { cp, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { chromium, expect, test: base } = require('@playwright/test');
const { startFakeServer, startLoopbackServer } = require('./fake-server');

const extensionDir = path.resolve(__dirname, '../../extension');
const pagesDir = path.resolve(__dirname, '../pages');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.webm': 'audio/webm',
};

async function launchWithExtension({ skipDeclarativeContentAt, translationRetryMs } = {}) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'subtitle-tutor-e2e-'));
  let context;
  async function close() {
    try {
      await context?.close();
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  try {
    let loadedExtension = extensionDir;
    if (skipDeclarativeContentAt || translationRetryMs !== undefined) {
      loadedExtension = path.join(profile, 'extension');
      await cp(extensionDir, loadedExtension, { recursive: true });
    }
    if (skipDeclarativeContentAt) {
      const file = path.join(loadedExtension, 'manifest.json');
      const manifest = JSON.parse(await readFile(file, 'utf8'));
      const entry = manifest.content_scripts.find(({ js }) => js.includes('content.js'));
      entry.exclude_globs = [skipDeclarativeContentAt];
      await writeFile(file, JSON.stringify(manifest));
    }
    if (translationRetryMs !== undefined) {
      const file = path.join(loadedExtension, 'content.js');
      const original = await readFile(file, 'utf8');
      const patched = original.replace(/const TRANSLATION_RETRY_MS = [\d_]+;/, `const TRANSLATION_RETRY_MS = ${translationRetryMs};`);
      if (patched === original) throw new Error('Could not shorten the overlay translation retry');
      await writeFile(file, patched);
    }
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + loadedExtension,
        '--load-extension=' + loadedExtension,
      ],
    });
    const sw = context.serviceWorkers()[0] ||
      await context.waitForEvent('serviceworker', { timeout: 15_000 });
    return { context, sw, extId: new URL(sw.url()).hostname, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function waitForIframeOwner(extension, page, frameUrl) {
  await extension.sw.evaluate(async ({ url, frameUrl }) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
    const frame = frames.find((entry) => entry.frameId > 0 && entry.url === frameUrl);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frame.frameId] },
      func: () => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          chrome.runtime.onMessage.removeListener(onMessage);
          reject(new Error('Timed out waiting for iframe ownership'));
        }, 8000);
        function onMessage(message) {
          if (message.type !== 'frame:owners' || !message.subtitles) return;
          clearTimeout(timer);
          chrome.runtime.onMessage.removeListener(onMessage);
          resolve(true);
        }
        chrome.runtime.onMessage.addListener(onMessage);
      }),
    });
    if (!result) throw new Error('Iframe ownership was not granted');
  }, { url: page.url(), frameUrl });
}

async function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      const file = path.resolve(pagesDir, '.' + pathname);
      const contentType = contentTypes[path.extname(file)];
      if (!contentType || !file.startsWith(pagesDir + path.sep)) {
        res.writeHead(404).end();
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': data.length });
      res.end(data);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    }
  });
  return startLoopbackServer(server);
}

async function openVideo(extension, url) {
  const page = await extension.context.newPage();
  await page.goto(url);
  await page.evaluate(() => window.videoReady);
  await expect.poll(() => extension.sw.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
    if (!tab) return false;
    return (await chrome.tabs.sendMessage(tab.id, { type: 'cmd', cmd: 'state' }, { frameId: 0 }))?.ok;
  }, url).catch(() => false)).toBe(true);
  const video = page.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(2);
  return { page, video };
}

async function seek(video, position) {
  return video.evaluate((v, t) => new Promise((resolve) => {
    if (v.currentTime === t) return resolve(t);
    v.addEventListener('seeked', () => resolve(v.currentTime), { once: true });
    v.currentTime = t;
  }), position);
}

const attribute = (node, name) => node.attributes?.filter((_, i) => i % 2 === 0).includes(name);
const children = (node) => node.children || [];
const text = (node) => node.nodeType === 3 ? node.nodeValue : children(node).map(text).join('');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of children(node)) {
    const match = find(child, predicate);
    if (match) return match;
  }
}

// Text of the pool-underlined pieces, one entry per match (a match may span word buttons and spaces).
function poolTexts(node) {
  const groups = [];
  let lastId;
  (function walk(current) {
    const attrs = current.attributes || [];
    const at = attrs.findIndex((value, i) => i % 2 === 0 && value === 'data-pool');
    if (at >= 0) {
      if (attrs[at + 1] !== lastId) groups.push('');
      lastId = attrs[at + 1];
      groups[groups.length - 1] += text(current);
      return;
    }
    children(current).forEach(walk);
  })(node);
  return groups;
}

async function readOverlay(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const host = find(root, (node) => attribute(node, 'data-st-subs-overlay'));
  if (!host) return { cue: '', translation: '', markDot: false };
  const shadow = host.shadowRoots[0];
  const part = (name) => find(shadow, (node) => node.attributes?.includes(name));
  const visible = (el) => !!el && !attribute(host, 'hidden') && !attribute(el, 'hidden');
  const cue = part('line') || part('line with-translation');
  const translation = part('translation');
  const status = part('status');
  return {
    cue: visible(cue) ? text(cue) : '',
    translation: visible(translation) ? text(translation) : '',
    markDot: visible(part('mark-dot')),
    status: visible(status) ? status.attributes[status.attributes.indexOf('data-state') + 1] : '',
    mode: shadow.shadowRootType,
    hasWordButton: !!find(shadow, (node) => node.nodeName === 'BUTTON' && attribute(node, 'data-word')),
    pool: visible(cue) ? poolTexts(cue) : [],
  };
}

const test = base.extend({
  translationRetryMs: [undefined, { option: true }],
  staticServer: async ({}, use) => {
    const server = await startStaticServer();
    try {
      await use(server);
    } finally {
      await server.close();
    }
  },
  fakeServer: async ({}, use) => {
    const server = await startFakeServer();
    try {
      await use(server);
    } finally {
      await server.close();
    }
  },
  extension: async ({ fakeServer, translationRetryMs }, use) => {
    const extension = await launchWithExtension({ translationRetryMs });
    try {
      await extension.sw.evaluate(async (server) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...settings, server } });
      }, fakeServer.url);
      await use(extension);
    } finally {
      await extension.close();
    }
  },
});

module.exports = { launchWithExtension, openVideo, readOverlay, seek, startStaticServer, test, waitForIframeOwner };
