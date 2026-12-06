const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { chromium, test: base } = require('@playwright/test');
const { startFakeServer, startLoopbackServer } = require('./fake-server');

const extensionDir = path.resolve(__dirname, '../../extension');
const pagesDir = path.resolve(__dirname, '../pages');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.webm': 'audio/webm',
};

async function launchWithExtension() {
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
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      args: [
        '--disable-extensions-except=' + extensionDir,
        '--load-extension=' + extensionDir,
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

const test = base.extend({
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
  extension: async ({ fakeServer }, use) => {
    const extension = await launchWithExtension();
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

module.exports = { launchWithExtension, startStaticServer, test };
