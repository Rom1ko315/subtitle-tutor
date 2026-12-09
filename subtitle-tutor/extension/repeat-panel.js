// «Повторы»: videos with marks older than a week, collapsed in the settings and loaded only when opened.
// A title and «▶» per video — no counts, no reminders. ▶ starts the repeat on the server, then opens the
// video about 30 s before its first mark without the subtitle auto-start (per-channel choice, else by video language) (once).
import { t } from './i18n.js';
import './lib/conversation.js';

export function createRepeatList(ctx) {
  const $ = (id) => document.getElementById(id);
  const { repeatStart } = globalThis.ST_Conversation;
  let loading = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function renderRow(row) {
    const item = el('div', 'repeat-row');
    item.append(el('span', 'repeat-title', row.title || row.url || row.videoId));
    const start = repeatStart(row);
    if (!start) return item;
    const button = el('button', 'link repeat-open', '▶');
    button.type = 'button';
    button.title = t('repeat_open');
    let busy = false; // a double click opens one tab and starts one repeat
    button.onclick = async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      try {
        // Not counted when the server is away; the video still opens.
        await ctx.api('/repeat/start', { videoId: row.videoId }, { timeoutMs: 8000 }).catch(() => null);
        const reply = await chrome.runtime.sendMessage({ type: 'bg:open-scene', url: start.url, t: start.t, repeat: true }).catch(() => null);
        if (!reply?.ok) button.hidden = true;
      } finally {
        busy = false;
        button.disabled = false;
      }
    };
    item.append(' ', button);
    return item;
  }

  async function load() {
    const id = ++loading;
    const box = $('repeatItems');
    box.replaceChildren(el('p', 'hint', '…'));
    let reply;
    try {
      reply = await ctx.api('/repeat/candidates', undefined, { timeoutMs: 8000 });
    } catch (error) {
      if (id === loading) box.replaceChildren(el('p', 'hint', error?.offline ? t('server_offline') : t('repeat_failed')));
      return;
    }
    if (id !== loading) return;
    const rows = (Array.isArray(reply?.candidates) ? reply.candidates : []).filter((row) => typeof row?.videoId === 'string' && row.videoId);
    box.replaceChildren(...(rows.length ? rows.map(renderRow) : [el('p', 'hint', t('repeat_empty'))]));
  }

  function start() {
    const list = $('repeatList');
    list.addEventListener('toggle', () => {
      if (list.open) void load();
    });
  }

  return { start };
}
