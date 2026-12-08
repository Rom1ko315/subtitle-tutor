const http = require('node:http');
const { isAllowedHost } = require('../../server/cors');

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
  const unavailable = new Set();
  const translationReplies = new Map();
  const markIds = new Map();
  let cues = streamLines;
  let nextMarkId = 1;
  let reviewReply = { empty: true };
  let lastReview = { none: true };
  let features = {};
  let poolRows = [];
  let lateTextViaPlayer = false;
  let streamHeld = false; // recognition has not produced a line yet
  let transcript = '';
  let transcriptDelay = 0;
  let conversationReplies = [];
  let repeats = { candidates: [], journal: [] };
  const server = http.createServer(async (req, res) => {
    if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
      res.writeHead(403).end();
      return;
    }
    const { pathname: path, searchParams } = new URL(req.url, 'http://127.0.0.1');
    const record = { method: req.method, path, body: null };
    if (searchParams.size) record.query = Object.fromEntries(searchParams);
    requests.push(record);
    res.once('finish', () => { record.status = res.statusCode; });
    res.once('close', () => { if (!res.writableFinished) record.aborted = true; });
    res.setHeader('Content-Type', 'application/json');
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = !String(req.headers['content-type'] || '').includes('json') && path === '/transcribe';
      if (chunks.length) record.body = raw ? { bytes: Buffer.concat(chunks).length } : JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400).end(JSON.stringify({ error: 'Invalid JSON body' }));
      return;
    }

    if (unavailable.has(path)) {
      res.writeHead(503).end(JSON.stringify({ error: 'Temporarily unavailable' }));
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
        if (req.method === 'POST' && record.body?.kind === 'word' &&
            (typeof record.body.term !== 'string' || !record.body.term.trim())) {
          res.writeHead(400).end(JSON.stringify({ error: 'Invalid mark' }));
          return;
        }
        if (req.method === 'POST') {
          const clientId = record.body?.clientId;
          const id = markIds.get(clientId) ?? nextMarkId++;
          if (clientId) markIds.set(clientId, id);
          response = { ok: true, id };
        } else if (req.method === 'GET') response = { marks: [] };
        break;
      case '/diag/mark-late-text':
        res.writeHead(204).end();
        return;
      case '/settings':
        response = { marks: { lateTextViaPlayer }, features, pool: { retireAfter: 8 } };
        break;
      case '/pool':
        response = searchParams.get('active') === '1'
          ? poolRows.filter((row) => !row.retired_at).map(({ id, term }) => ({ id, term })) : poolRows;
        break;
      case '/dictionary':
        response = { word: record.body.word, meaning: 'смысл', provider: 'gemma' };
        break;
      case '/pool/seen':
        response = { ok: true, counted: 0 };
        break;
      case '/stream/push':
        streamJobs.set(record.body.videoId, Math.max(streamJobs.get(record.body.videoId) || 0, record.body.end));
        response = { ok: true };
        break;
      case '/stream/tick': {
        const { videoId, t, since = 0 } = record.body;
        const end = streamJobs.get(videoId);
        response = end === undefined ? { status: 'none' } : {
          status: 'ok', error: null, lines: streamHeld ? [] : cues.filter((line) => line.seq > since),
          seq: streamHeld ? since : cues.length, ahead: Math.max(0, 6 - t), buffered: Math.max(0, end - t), lang: cues[0].lang,
        };
        break;
      }
      case '/stream/stop':
        streamJobs.delete(record.body.videoId);
        response = { ok: true };
        break;
      case '/translate/lines': {
        const unsure = [];
        response = {
          lines: (record.body?.lines || []).map((line, i) => {
            const reply = translationReplies.get(line)?.shift();
            if (!reply) return record.body.to.toUpperCase() + ': ' + line;
            if (reply.unsure) unsure.push(i);
            return reply.text;
          }),
          provider: 'fake', fallback: null, unsure,
        };
        break;
      }
      case '/translate/sentence': {
        const { text, to } = record.body;
        const reply = translationReplies.get(text)?.shift();
        if (reply?.status) {
          res.writeHead(reply.status).end(JSON.stringify({ error: 'Sentence request failed' }));
          return;
        }
        response = { translation: reply?.text ?? to.toUpperCase() + ': ' + text, unsure: !!reply?.unsure };
        break;
      }
      case '/review/run':
        response = reviewReply;
        if (reviewReply.id) lastReview = reviewReply;
        break;
      case '/review/last':
        response = lastReview;
        break;
      case '/translate/reset':
        response = { ok: true, lines: 1, sentences: 0 };
        break;
      case '/transcribe':
        if (transcriptDelay) await new Promise((resolve) => setTimeout(resolve, transcriptDelay));
        response = { text: transcript, language: 'en', uncertain_words: [] };
        break;
      case '/conversation': {
        // A reply: a string, {reply, delay} or {status, body}.
        const next = conversationReplies.shift() ?? 'Go on.';
        if (next.delay) await new Promise((resolve) => setTimeout(resolve, next.delay));
        if (next.status) {
          res.writeHead(next.status).end(JSON.stringify(next.body));
          return;
        }
        response = { reply: typeof next === 'string' ? next : next.reply, ms: 5 };
        break;
      }
      case '/chat':
        response = { show: 'Ok.', say: [], provider: 'gemma', actions: [] };
        break;
      case '/tts':
        response = { audio: [] };
        break;
      case '/repeat/candidates':
        response = { candidates: repeats.candidates };
        break;
      case '/repeat/start':
        response = { ok: true, videoId: record.body?.videoId, firstMarks: 3 };
        break;
      case '/repeat/journal':
        response = { lines: repeats.journal };
        break;
      case '/learning/progress':
        response = { profile: null, journal: null, history: [], resolvedMistakes: [], currentMistakes: [], words: { recentLearned: [] } };
        break;
    }
    if (req.method === 'PATCH' && path.startsWith('/marks/client/') &&
        markIds.has(path.slice('/marks/client/'.length))) {
      response = { ok: true };
    }
    if (!response) {
      res.writeHead(404).end(JSON.stringify({ error: 'Unknown route' }));
      return;
    }
    res.end(JSON.stringify(response));
  });
  return {
    ...await startLoopbackServer(server), requests, dropStream: (id) => streamJobs.delete(id),
    setStreamLines(lines) { cues = lines; },
    holdStream(on) { streamHeld = on; },
    setReviewReply(reply) { reviewReply = reply; },
    setFeatures(next) { features = next; },
    setPool(rows) { poolRows = rows; },
    setLateTextViaPlayer(on) { lateTextViaPlayer = on; },
    setTranslationReplies(text, replies) { translationReplies.set(text, replies.slice()); },
    setTranscript(text, delay = 0) {
      transcript = text;
      transcriptDelay = delay;
    },
    setConversationReplies(replies) { conversationReplies = replies.slice(); },
    setRepeats(next) { repeats = next; },
    setUnavailable(path, down) {
      if (down) unavailable.add(path);
      else unavailable.delete(path);
    },
  };
}

module.exports = { startFakeServer, startLoopbackServer, streamLines };
