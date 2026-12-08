// «Разбор»: on request only — no reminders, badges or counts. Shows ≤3 items with the marked line,
// the reply line and «▶ сцена», blind marks as plain scene lines, then 2 recommendations + «своё».
// Model text is inserted with textContent only.
import { t } from './i18n.js';

export function createReview(ctx) {
  const $ = (id) => document.getElementById(id);
  let running = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function clock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
    return (parts[0] ? parts[0] + ':' + String(parts[1]).padStart(2, '0') : String(parts[1])) + ':' + String(parts[2]).padStart(2, '0');
  }

  function sceneButton(scene, label = t('review_scene')) {
    if (!scene?.url || !Number.isFinite(scene.t)) return null;
    const button = el('button', 'link review-scene', label);
    button.type = 'button';
    // No tab plays it and the url cannot be opened: hide the button instead of doing nothing.
    button.onclick = async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'bg:open-scene', url: scene.url, t: scene.t }).catch(() => null);
      if (!reply?.ok) button.hidden = true;
    };
    return button;
  }

  // «Разговор» about this mark: the review closes, the conversation in the panel takes the mark as its scene.
  function talkButton(mark) {
    if (!ctx.talk || !Number.isSafeInteger(mark?.mark_id) || !mark.line) return null;
    const button = el('button', 'link review-talk', t('review_talk'));
    button.type = 'button';
    button.title = t('btn_conv');
    button.onclick = () => {
      $('review').classList.add('hidden');
      ctx.talk({ markId: mark.mark_id, line: mark.line });
    };
    return button;
  }

  function renderItem(item) {
    const box = el('div', 'review-item');
    if (item.term) box.append(el('b', 'review-term', item.term));
    box.append(el('div', 'review-line', '«' + item.line + '»'));
    if (item.next) box.append(el('div', 'review-next', item.next));
    if (item.meaning) box.append(el('p', 'review-meaning', item.meaning));
    if (item.example) box.append(el('p', 'review-example', item.example));
    const scene = sceneButton(item);
    if (scene) box.append(scene);
    const talk = talkButton(item);
    if (talk) box.append(talk);
    if (item.previous?.context) {
      const previous = el('div', 'review-previous',
        t('review_previous', { line: item.previous.context, title: item.previous.title || '' }).replace(/ — $/, ''));
      const again = sceneButton(item.previous, '▶');
      if (again) previous.append(' ', again);
      box.append(previous);
    }
    return box;
  }

  function renderReview(review, target) {
    for (const item of review.items || []) target.append(renderItem(item));
    // Every other mark of the run: its line, the term if any and «▶» — no counts, no heading.
    for (const mark of review.compact || []) {
      const row = el('div', 'review-compact', '«' + mark.line + '»' + (mark.term ? ' — ' + mark.term : ''));
      const button = sceneButton(mark, '▶');
      if (button) row.append(' ', button);
      target.append(row);
    }
    for (const blind of review.blind || []) {
      const row = el('div', 'review-blind');
      const button = sceneButton(blind, t('review_scene') + (blind.title ? ' — ' + blind.title : '') + ', ' + clock(blind.t ?? 0));
      // A blind mark without a time (e.g. a word looked up on a page) is still listed, without «▶».
      if (button) row.append(button);
      else row.textContent = t('review_blind_mark') + (blind.title || blind.url ? ' — ' + (blind.title || blind.url) : '');
      target.append(row);
    }
    if (review.recommendations?.length) {
      target.append(el('h3', '', t('review_next_time')));
      for (const rec of review.recommendations) {
        const line = el('p', 'review-rec', rec.text);
        if (rec.reason) line.append(el('span', 'review-reason', ' — ' + rec.reason));
        target.append(line);
      }
      target.append(el('p', 'review-rec', t('review_own')));
    }
  }

  function errorText(error) {
    const code = error?.body?.error;
    if (code === 'review_running') return t('review_running');
    if (code === 'local_unavailable' || code === 'local_busy') return t('review_local_down');
    if (error?.offline) return t('server_offline');
    return t('review_failed');
  }

  async function open() {
    const box = $('review');
    box.classList.remove('hidden');
    if (running) return;
    running = true;
    const body = $('reviewBody');
    body.replaceChildren(el('p', 'hint', t('review_busy')));
    try {
      const review = await ctx.api('/review/run', {}, { timeoutMs: 150_000 });
      body.replaceChildren();
      if (review.waiting) {
        body.append(el('p', 'hint', t('review_waiting')));
      } else if (review.empty) {
        body.append(el('p', 'hint', t('review_empty')));
        const last = await ctx.api('/review/last', undefined, { timeoutMs: 8000 }).catch(() => null);
        if (last && !last.none) {
          body.append(el('h3', '', t('review_last')));
          renderReview(last, body);
        }
      } else {
        renderReview(review, body);
        // Terms the review added to the pool are underlined from now on.
        ctx.reviewed?.();
      }
    } catch (error) {
      body.replaceChildren(el('p', 'hint review-error', errorText(error)));
    } finally {
      running = false;
    }
  }

  function start() {
    $('btnReview').onclick = open;
    $('reviewClose').onclick = () => $('review').classList.add('hidden');
  }

  return { start, open };
}
