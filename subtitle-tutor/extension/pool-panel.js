// «Пул»: the user's own pool items, collapsed in the settings and loaded only when opened.
// Term, context, date and «▶» to the own scene. No counts, no statuses, nothing to maintain.
import { t, getLang } from './i18n.js';

export function createPoolList(ctx) {
  const $ = (id) => document.getElementById(id);
  let loading = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // The same «▶ сцена» path as the review: the background seeks an open tab or opens the url at t − 3 s.
  function sceneButton(row) {
    if (typeof row.url !== 'string' || !row.url || !Number.isFinite(row.t)) return null;
    const button = el('button', 'link pool-scene', '▶');
    button.type = 'button';
    button.title = t('pool_scene');
    button.onclick = async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'bg:open-scene', url: row.url, t: row.t }).catch(() => null);
      if (!reply?.ok) button.hidden = true;
    };
    return button;
  }

  function date(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toLocaleDateString(getLang()) : '';
  }

  function renderRow(row) {
    const item = el('div', 'pool-row');
    item.append(el('b', 'pool-term', row.term));
    if (row.context) item.append(' ', el('span', 'pool-context', '«' + row.context + '»'));
    const when = date(row.last_mark_at || row.added_at);
    if (when) item.append(' ', el('span', 'pool-date', when));
    const scene = sceneButton(row);
    if (scene) item.append(' ', scene);
    return item;
  }

  async function load() {
    const id = ++loading;
    const box = $('poolItems');
    $('poolList').querySelector('.pool-hint').textContent = t('pool_hint', { n: ctx.retireAfter() });
    box.replaceChildren(el('p', 'hint', '…'));
    let rows;
    try {
      rows = await ctx.api('/pool?limit=100', undefined, { timeoutMs: 8000 });
    } catch (error) {
      if (id === loading) box.replaceChildren(el('p', 'hint', error?.offline ? t('server_offline') : t('pool_failed')));
      return;
    }
    if (id !== loading) return;
    const usable = Array.isArray(rows) ? rows.filter((row) => typeof row?.term === 'string' && row.term) : [];
    box.replaceChildren(...(usable.length ? usable.map(renderRow) : [el('p', 'hint', t('pool_empty'))]));
  }

  function start() {
    const list = $('poolList');
    list.addEventListener('toggle', () => {
      if (list.open) void load();
    });
  }

  return { start };
}
