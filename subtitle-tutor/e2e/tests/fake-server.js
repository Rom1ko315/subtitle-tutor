const http = require('node:http');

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
        response = req.method === 'GET' ? { marks: [] } : { ok: true, id: 1 };
        break;
      case '/stream/tick':
        response = { status: 'ok', lines: [], seq: 0, ahead: 0, buffered: 0, lang: 'en' };
        break;
      case '/translate/lines':
        response = { lines: (record.body?.lines || []).map(() => 'Test translation'), provider: 'fake', fallback: null };
        break;
      default:
        if (path.startsWith('/stream/')) response = { ok: true };
    }
    if (!response) {
      res.writeHead(404).end(JSON.stringify({ error: 'Unknown route' }));
      return;
    }
    res.end(JSON.stringify(response));
  });
  return { ...await startLoopbackServer(server), requests };
}

module.exports = { startFakeServer, startLoopbackServer };
