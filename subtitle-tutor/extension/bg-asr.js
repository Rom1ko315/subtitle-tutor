// One look-ahead stream per tab. The video's clock drives ticks through its port.
(() => {
  const { createAsrQueue } = globalThis.ST_AsrQueue;
  const { replaceCueLines } = globalThis.ST_Cues;
  const { webVideoId } = globalThis.ST_VideoId;
  const sessions = new Map();
  const operations = new Map();
  const connections = new Map();
  const storageKey = (tabId) => 'streamAsr:' + tabId;
  const connectionKey = (tabId, frameId) => tabId + ':' + frameId;

  function serialize(tabId, operation) {
    const result = (operations.get(tabId) || Promise.resolve()).then(operation);
    operations.set(tabId, result);
    result.finally(() => {
      if (operations.get(tabId) === result) operations.delete(tabId);
    }).catch(() => {});
    return result;
  }

  function makeSession(data) {
    const s = { data, fragments: 0, lines: [], since: 0, lastTick: 0, askedAt: 0, latest: {} };
    s.queue = createAsrQueue((fragment) => request(s, '/stream/push', fragment, 28_000));
    return s;
  }

  async function getSession(tabId) {
    if (sessions.has(tabId)) return sessions.get(tabId);
    const key = storageKey(tabId);
    const data = (await chrome.storage.session.get(key))[key];
    if (!data) return null;
    const s = makeSession(data);
    sessions.set(tabId, s);
    return s;
  }

  function save(s) {
    return chrome.storage.session.set({ [storageKey(s.data.tabId)]: s.data });
  }

  function request(s, route, body, timeout = 5_000) {
    return postLocalJson(route, { ...body, videoId: s.data.jobId }, timeout, s.data.server);
  }

  function post(connection, message) {
    try { connection?.port.postMessage(message); } catch {}
  }

  function active(s) {
    return sessions.get(s.data.tabId) === s;
  }

  function packet(s, lines = [], extra = {}) {
    const { tabId, videoId, overlay, panel } = s.data;
    return {
      type: 'asr:lines', tabId, videoId, overlay, panel, fragments: s.fragments,
      status: 'waiting', ahead: 0, buffered: 0, ...s.latest, ...extra, lines,
    };
  }

  function publish(s, lines, extra) {
    const message = packet(s, lines, extra);
    post(s.connection, { ...message, source: s.data.source });
    chrome.runtime.sendMessage(message).catch(() => {});
  }

  function replay(s) {
    s.askedAt = Date.now();
    s.queue.reset();
    post(s.connection, { type: 'asr:state', source: s.data.source, active: true, replay: true });
  }

  function bind(s, connection) {
    if (!connection || s.connection === connection) return;
    s.connection = connection;
    // The restarted worker can recover the full transcript using since=0.
    replay(s);
    if (s.lines.length) post(connection, { ...packet(s, s.lines), source: s.data.source });
  }

  async function stop(tabId, reason) {
    const s = await getSession(tabId);
    if (!s) return;
    await chrome.storage.session.remove(storageKey(tabId));
    sessions.delete(tabId);
    publish(s, [], { status: 'stopped' });
    post(s.connection, { type: 'asr:stopped', source: s.data.source, reason });
    // Let the in-flight push finish before removing its server job.
    void s.queue.close().then(() => request(s, '/stream/stop')).catch(() => {});
  }

  async function start(tabId, frameId, videoId, source, owner, connection) {
    let s = await getSession(tabId);
    if (s && (s.data.source !== source || s.data.videoId !== videoId || s.data.frameId !== frameId)) {
      await stop(tabId, 'video-changed');
      s = null;
    }
    if (!s) {
      const data = {
        tabId, frameId, videoId, source, jobId: 'tab-stream:' + crypto.randomUUID(),
        server: await localServerUrl(), overlay: false, panel: false,
      };
      s = makeSession(data);
      sessions.set(tabId, s);
    }
    s.data[owner] = true;
    if (connection) s.data.documentId = connection.documentId;
    await save(s);
    bind(s, connection);
    return s;
  }

  async function select(connection, message) {
    const { tabId, frameId, documentId } = connection;
    const { source, overlay } = message;
    const key = connectionKey(tabId, frameId);
    if (connections.get(key) !== connection || typeof source !== 'string') return;
    connection.source = source;
    const s = await getSession(tabId);
    const matches = s?.data.source === source && s.data.frameId === frameId &&
      (!s.data.documentId || s.data.documentId === documentId);
    if (s && s.data.frameId === frameId && !matches) await stop(tabId, 'video-changed');
    if (overlay === true) {
      const tab = await chrome.tabs.get(tabId);
      await start(tabId, frameId, webVideoId(tab.url), source, 'overlay', connection);
    } else if (matches && s.data.panel) {
      s.data.overlay = false;
      s.data.documentId = documentId;
      await save(s);
      bind(s, connection);
    } else if (matches) {
      await stop(tabId, 'overlay-disabled');
    } else {
      post(connection, { type: 'asr:state', source, active: false });
    }
  }

  async function tick(s, { t, paused, rate }) {
    const now = Date.now();
    if (!Number.isFinite(t) || s.ticking || now - s.lastTick < 950) return;
    s.lastTick = now;
    s.ticking = true;
    try {
      const r = await request(s, '/stream/tick', { t, paused: !!paused, rate, since: s.since });
      if (!active(s)) return;
      if (r.status === 'none' || r.seq < s.since) {
        s.since = 0;
        if (!s.queue.pending && now - s.askedAt >= 3_000) replay(s);
      } else if (Number.isFinite(r.seq)) {
        s.since = r.seq;
      }
      const lines = r.lines || [];
      if (lines.length) s.lines = replaceCueLines(s.lines, lines);
      s.latest = { status: r.status, error: r.error, ahead: r.ahead ?? 0, buffered: r.buffered ?? 0, lang: r.lang };
      publish(s, lines);
    } catch (error) {
      if (active(s)) publish(s, [], { status: 'offline', error: error.message });
    } finally {
      s.ticking = false;
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    const { tab, frameId, documentId } = port.sender || {};
    if (port.name !== 'asr' || tab?.id == null) return;
    const tabId = tab.id;
    const key = connectionKey(tabId, frameId);
    const connection = { tabId, frameId, documentId, port };
    connections.set(key, connection);
    port.onMessage.addListener((msg) => {
      if (msg.type === 'cs:asr-select') {
        void serialize(tabId, () => select(connection, msg)).catch(() => {});
        return;
      }
      const s = sessions.get(tabId);
      if (s?.connection !== connection || msg.source !== s.data.source) return;
      if (msg.type === 'cs:asr-leave') {
        void serialize(tabId, () => active(s) && stop(tabId, 'video-left')).catch(() => {});
      } else if (msg.type === 'cs:time') {
        void tick(s, msg);
      } else if (msg.type === 'cs:mse' && Number.isFinite(msg.start) && msg.end > msg.start && typeof msg.data === 'string') {
        const { sb, mime, start, end, init, data } = msg;
        if (++s.fragments === 1) {
          publish(s, []);
          if (captureTabId === tabId) void stopCapture().catch(() => {});
        }
        s.queue.enqueue({ sb, mime, start, end, init, data }).catch((error) => {
          if (!active(s)) return;
          if (error.body?.error === 'stream_init_required' && Date.now() - s.askedAt >= 3000) {
            s.since = 0;
            replay(s);
          } else {
            publish(s, [], { status: 'error', error: error.message });
          }
        });
      }
    });
    port.onDisconnect.addListener(() => {
      if (connections.get(key) === connection) connections.delete(key);
      const s = sessions.get(tabId);
      if (s?.connection === connection) s.connection = null;
    });
  });

  async function startPanel({ tabId, frameId, videoId }) {
    const shared = await serialize(tabId, async () => {
      const current = await getSession(tabId);
      if (current?.data.videoId !== videoId || !current.data.overlay) return null;
      current.data.panel = true;
      await save(current);
      return { ok: true, state: packet(current, current.lines) };
    });
    if (shared) return shared;
    const { source } = await chrome.tabs.sendMessage(tabId, { type: 'asr:panel-connect' }, { frameId }) || {};
    if (!source) return { ok: false };
    return serialize(tabId, async () => {
      const tab = await chrome.tabs.get(tabId);
      if (videoId !== webVideoId(tab.url)) return { ok: false };
      const connection = connections.get(connectionKey(tabId, frameId));
      const s = await start(tabId, frameId, videoId, source, 'panel', connection?.source === source ? connection : null);
      return { ok: true, state: packet(s, s.lines) };
    });
  }

  async function stopPanel({ tabId, videoId }) {
    const s = await getSession(tabId);
    if (!s?.data.panel || (videoId && s.data.videoId !== videoId)) return { ok: true };
    if (s.data.overlay) {
      s.data.panel = false;
      await save(s);
      publish(s, []);
    } else {
      await stop(tabId, 'panel-stopped');
    }
    return { ok: true };
  }
  globalThis.ST_BgAsr = {
    releasePanel: (tabId) => serialize(tabId, () => stopPanel({ tabId })),
    pending: (tabId) => sessions.get(tabId)?.queue.pending, // for the diagnostics heartbeat
  };

  // Auto-start preferences (lib/display.js): every write is one read-modify-write in one chain.
  const { rememberChoice, migrateAutoLangs, clearOldOffs } = globalThis.ST_Display;
  let writingPreferences = Promise.resolve();
  function writePreferences(change) {
    const next = writingPreferences.then(async () => {
      const { subsByChannel, subsByLang, subsOffBackup } = await chrome.storage.local.get(['subsByChannel', 'subsByLang', 'subsOffBackup']);
      const entries = change(subsByChannel, subsByLang, subsOffBackup);
      if (entries) await chrome.storage.local.set(entries);
      return { ok: true };
    });
    writingPreferences = next.catch(() => {});
    return next;
  }

  function rememberPreference(channel, enabled, lang) {
    return writePreferences((subsByChannel, subsByLang) => {
      const { channels, langs } = rememberChoice({ channels: subsByChannel, langs: subsByLang },
        { channel, on: enabled, lang: typeof lang === 'string' ? lang : null });
      const entries = { subsByChannel: channels };
      if (JSON.stringify(langs) !== JSON.stringify(subsByLang ?? {})) entries.subsByLang = langs;
      return entries;
    });
  }

  // Once per profile: `subsByLang` from the channels turned on before (English if a YouTube channel was).
  void writePreferences((subsByChannel, subsByLang) => {
    const langs = migrateAutoLangs(subsByChannel, subsByLang);
    return langs && { subsByLang: langs };
  }).catch(() => {});
  // Once, right after it: old YouTube «off» entries (they meant nothing before) go to `subsOffBackup`.
  void writePreferences((subsByChannel, subsByLang, subsOffBackup) => {
    const cleared = clearOldOffs(subsByChannel, subsOffBackup);
    return cleared && { subsByChannel: cleared.channels, subsOffBackup: cleared.backup };
  }).catch(() => {});

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    let result;
    const fromPanel = sender.url === chrome.runtime.getURL('sidepanel.html');
    if (msg.type === 'bg:asr-start' && fromPanel) result = startPanel(msg);
    else if (msg.type === 'bg:asr-stop' && fromPanel) result = serialize(msg.tabId, () => stopPanel(msg));
    else if (msg.type === 'bg:asr-state' && fromPanel) {
      result = serialize(msg.tabId, async () => {
        const s = await getSession(msg.tabId);
        return { ok: true, state: s && packet(s, s.lines) };
      });
    } else if (msg.type === 'cs:asr-translate' && sender.tab) {
      const from = msg.from === 'ru' ? 'ru' : 'en';
      const body = { lines: msg.lines, from, to: from === 'ru' ? 'en' : 'ru' };
      if (Array.isArray(msg.before)) body.before = msg.before;
      if (Array.isArray(msg.after)) body.after = msg.after;
      result = postLocalJson('/translate/lines', body, 28_000);
    } else if (msg.type === 'cs:translate-sentence' && sender.tab) {
      const { text, from, to, videoId, title, channel, before, after } = msg;
      result = postLocalJson('/translate/sentence', { text, from, to, videoId, title, channel, before, after }, 28_000);
    } else if (msg.type === 'cs:subs-preference' && sender.tab && typeof msg.channel === 'string') {
      result = rememberPreference(msg.channel, msg.enabled === true, msg.lang);
    } else return;
    result.then(reply, (error) => reply({
      ok: false, error: error.body?.error || error.message, reason: error.body?.reason, freeRamGb: error.body?.freeRamGb,
      ...(msg.type === 'cs:translate-sentence' ? { status: error.status } : {}),
    }));
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void serialize(tabId, () => stop(tabId, 'tab-closed')).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((tabId, { url }) => {
    if (!url) return;
    void serialize(tabId, async () => {
      const s = await getSession(tabId);
      if (s && s.data.videoId !== webVideoId(url)) await stop(tabId, 'tab-navigation');
    }).catch(() => {});
  });
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, documentId }) => {
    void serialize(tabId, async () => {
      const s = await getSession(tabId);
      if (!s || (frameId !== 0 && frameId !== s.data.frameId) || s.data.documentId === documentId) return;
      const key = connectionKey(tabId, frameId);
      if (s.data.frameId === frameId && connections.get(key)?.documentId === s.data.documentId) connections.delete(key);
      await stop(tabId, 'document-navigation');
    }).catch(() => {});
  });
})();
