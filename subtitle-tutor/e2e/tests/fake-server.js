const http = require('node:http');

const streamLines = [
  { start: 1, end: 3.5, text: 'The quick brown fox jumps over the lazy dog.', lang: 'en', seq: 1 },
  { start: 4, end: 6, text: 'We are testing the speech recognizer today.', lang: 'en', seq: 2 },
];

async function startLoopbackServer(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

async function startFakeServer() {
  const requests = [];
  const streamJobs = new Map();
  let nextMarkId = 1;
  const server = http.createServer(async (req, res) => {
    const { pathname: path } = new URL(req.url, 'http://127.0.0.1');
    const record = { method: req.method, path, body: null };
    requests.push(record);
    res.setHeader('Content-Type', 'application/json');
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (chunks.length) record.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400).end(JSON.stringify({ error: 'Invalid JSON body' }));
      return;
    }

    let response;
    switch (path) {
      case '/health':
        response = { ok: true, version: 'e2e' };
        break;
      case '/journal/watch':
        response = { ok: true };
        break;
      case '/marks':
        if (req.method === 'POST') response = { ok: true, id: nextMarkId++ };
        else if (req.method === 'GET') response = { marks: [] };
        break;
      case '/stream/push':
        streamJobs.set(record.body.videoId, Math.max(streamJobs.get(record.body.videoId) || 0, record.body.end));
        response = { ok: true };
        break;
      case '/stream/tick': {
        const { videoId, t, since = 0 } = record.body;
        const end = streamJobs.get(videoId);
        response = end === undefined ? { status: 'none' } : {
          status: 'ok', error: null, lines: streamLines.filter((line) => line.seq > since),
          seq: streamLines.length, ahead: Math.max(0, 6 - t), buffered: Math.max(0, end - t), lang: 'en',
        };
        break;
      }
      case '/stream/stop':
        streamJobs.delete(record.body.videoId);
        response = { ok: true };
        break;
      case '/translate/lines':
        response = { lines: (record.body?.lines || []).map(() => 'Test translation'), provider: 'fake', fallback: null };
        break;
    }
    if (!response) {
      res.writeHead(404).end(JSON.stringify({ error: 'Unknown route' }));
      return;
    }
    res.end(JSON.stringify(response));
  });
  return { ...await startLoopbackServer(server), requests, dropStream: (id) => streamJobs.delete(id) };
}

module.exports = { startFakeServer, startLoopbackServer, streamLines };
