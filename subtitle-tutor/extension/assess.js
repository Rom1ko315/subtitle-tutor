// "Let's get to know each other": the adaptive level test (and the short re-check) in its own tab.
// The server keeps the state, so the page can be closed at any moment and continued later.
import { t, setLang, applyI18n } from './i18n.js';
import { PcmCapture, encodeWav, Player } from './audio.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let S = { server: 'http://127.0.0.1:8765', pair: 'ru-en' };
const native = () => (S.pair === 'en-ru' ? 'en' : 'ru');
const target = () => (S.pair === 'en-ru' ? 'ru' : 'en');
const kind = params.get('kind') === 'recheck' ? 'recheck' : 'initial';

let inTest = false; // a test is running on the server (closing the page = "abandon")
let busy = false;
let keys = {}; // keyboard shortcuts of the current screen
let pendingKeys = {}; // shortcuts collected while the next screen is being built
const player = new Player();

// ---------------------------------------------------------------- helpers
async function api(path, body, { raw, timeoutMs = 120000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const opts = { signal: ctrl.signal };
    if (raw) Object.assign(opts, { method: 'POST', body: raw, headers: { 'content-type': 'audio/wav' } });
    else if (body !== undefined) Object.assign(opts, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const r = await fetch(S.server + path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('timeout');
    if (e instanceof TypeError) throw new Error(t('server_offline'));
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
const langs = (extra = {}) => ({ targetLang: target(), nativeLang: native(), ...extra });
const qs = () => `?targetLang=${target()}&nativeLang=${native()}`;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function screen(...kids) {
  player.stop();
  stopRec(true);
  keys = pendingKeys;
  pendingKeys = {};
  const c = $('card');
  c.innerHTML = '';
  c.append(...kids.flat().filter(Boolean));
  const f = c.querySelector('[autofocus]');
  if (f) setTimeout(() => f.focus(), 30);
}

function setProgress(p, show = true) {
  $('stages').classList.toggle('hidden', !show || !p);
  $('btnStop').classList.toggle('hidden', !show);
  $('keys').classList.toggle('hidden', !show);
  if (!p) return;
  $('fill').style.width = Math.round(p.fraction * 100) + '%';
  const ol = $('stageNames');
  ol.innerHTML = '';
  p.stages.forEach((name, i) => ol.append(h('li', { class: i === p.stage ? 'on' : i < p.stage ? 'done' : '' }, name)));
}

function reactionBox(reaction, fact) {
  if (!reaction && !fact) return null;
  return h('div', { class: 'react' }, reaction || '', fact ? h('span', { class: 'fact' }, '💡 ' + fact) : null);
}

function errorBox(e) {
  return h('p', { class: 'err' }, t('as_err') + e.message);
}

function notify(extra = {}) {
  chrome.runtime.sendMessage({ type: 'learning:updated', ...extra }).catch(() => {});
}

// ---------------------------------------------------------------- start / resume
async function main() {
  const { settings } = await chrome.storage.local.get('settings');
  S = { ...S, ...(settings || {}) };
  setLang(native());
  applyI18n();
  document.title = t('as_title') + ' · Subtitle Tutor';
  $('btnStop').onclick = () => stop();
  document.addEventListener('keydown', onKey);
  window.addEventListener('pagehide', onLeave);

  if (params.get('mode') === 'quick') return selfScreen();
  let st;
  try {
    st = await api('/assess/status' + qs());
  } catch (e) {
    return screen(h('h1', {}, t('as_intro')), errorBox(e));
  }
  if (st.inProgress) return resumeScreen(st);
  introScreen();
}

function introScreen() {
  setProgress(null, false);
  const re = kind === 'recheck';
  screen(
    h('h1', {}, t(re ? 'as_recheck' : 'as_intro')),
    h('p', { class: 'sub' }, t(re ? 'as_recheck_sub' : 'as_intro_sub')),
    h('div', { class: 'row' },
      h('button', { class: 'primary', autofocus: '', onclick: () => begin(false) }, t('as_go')),
      re ? h('button', { class: 'secondary', onclick: () => window.close() }, t('as_later')) : h('button', { class: 'secondary', onclick: selfScreen }, t('as_quick'))
    )
  );
  keys.Enter = () => begin(false);
}

function resumeScreen(st) {
  setProgress(st.progress, false);
  $('stages').classList.remove('hidden');
  screen(
    h('h1', {}, st.message),
    h('div', { class: 'row' },
      h('button', { class: 'primary', autofocus: '', onclick: resume }, t('as_continue')),
      h('button', { class: 'secondary', onclick: () => begin(true) }, t('as_restart')),
      h('button', { class: 'dk', onclick: () => window.close() }, t('as_later'))
    )
  );
  keys.Enter = resume;
}

// "Start right away": three statements instead of the test.
function selfScreen() {
  setProgress(null, false);
  const pickSelf = async (choice) => {
    if (busy) return;
    busy = true;
    try {
      await api('/learning/self', langs({ choice }));
      notify();
      screen(
        h('h1', {}, '👍'),
        h('p', { class: 'sub' }, t('as_self_done')),
        h('div', { class: 'row' }, h('button', { class: 'primary', autofocus: '', onclick: () => window.close() }, t('as_done_btn')))
      );
      keys.Enter = () => window.close();
    } catch (e) {
      $('card').append(errorBox(e));
    } finally {
      busy = false;
    }
  };
  const opts = [['simple', 'as_self_simple'], ['subs', 'as_self_subs'], ['nosubs', 'as_self_nosubs']];
  screen(
    h('h2', {}, t('as_quick_q')),
    opts.map(([v, k], i) => h('button', { class: 'big', onclick: () => pickSelf(v), autofocus: i === 0 ? '' : null }, h('span', { class: 'k' }, i + 1), t(k))),
    h('div', { class: 'row' }, h('button', { class: 'dk', onclick: introScreen }, '← ' + t('as_title')))
  );
  opts.forEach(([v], i) => (keys[String(i + 1)] = () => pickSelf(v)));
}

async function begin(restart) {
  if (busy) return;
  busy = true;
  try {
    const r = await api('/assess/start', langs({ kind, restart }));
    if (r.resume) return resumeScreen(r);
    inTest = true;
    render(r.next, r.progress);
  } catch (e) {
    $('card').append(errorBox(e));
  } finally {
    busy = false;
  }
}

async function resume() {
  if (busy) return;
  busy = true;
  try {
    const r = await api('/assess/current' + qs());
    if (r.none) return introScreen();
    inTest = true;
    render(r.next, r.progress);
  } catch (e) {
    $('card').append(errorBox(e));
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------- tasks
let current = null;

function render(task, progress, reaction, fact) {
  current = task;
  setProgress(progress, true);
  const top = reactionBox(reaction, fact);
  if (!task) return;
  if (task.type === 'interests') return interestsScreen(task, top);
  if (task.type === 'speaking') return speakingScreen(task, top);
  return itemScreen(task, top);
}

function interestsScreen(task, top) {
  const chosen = new Set();
  const go = () => send({ interests: [...chosen] });
  const chips = task.options.map((o) => {
    const b = h('button', { class: 'chip', 'aria-pressed': 'false' }, o.label);
    b.onclick = () => {
      chosen.has(o.id) ? chosen.delete(o.id) : chosen.add(o.id);
      b.classList.toggle('on', chosen.has(o.id));
      b.setAttribute('aria-pressed', String(chosen.has(o.id)));
    };
    return b;
  });
  screen(top, h('h2', {}, t('as_interests')), h('div', { class: 'chips' }, chips), h('div', { class: 'row' }, h('button', { class: 'primary', autofocus: '', onclick: go }, t('as_next'))));
  keys.Enter = go;
}

function audioBlock(task) {
  if (!task.audio || !task.audio.length) return task.audioError ? h('p', { class: 'note' }, 'TTS: ' + task.audioError) : null;
  const btn = h('button', { class: 'play', title: t('as_replay') }, '🔊');
  const play = async () => {
    btn.classList.add('busy');
    await player.play(task.audio);
    btn.classList.remove('busy');
  };
  btn.onclick = play;
  pendingKeys[' '] = play;
  setTimeout(play, 250);
  return h('div', { class: 'audio' }, btn, h('span', { class: 'note' }, task.type === 'listening' ? t('as_listen') : t('as_replay')));
}

function itemScreen(task, top) {
  const parts = [top, h('p', { class: 'q' }, task.question)];
  if (task.type === 'listening') parts.push(audioBlock(task));
  if (task.sentence) parts.push(h('p', { class: 'sentence', html: rich(task.sentence) }));
  if (task.format === 'type') {
    const input = h('input', { class: 'answer', type: 'text', placeholder: t('as_type_ph'), autocomplete: 'off', spellcheck: 'false', autofocus: '' });
    const go = () => input.value.trim() && send({ id: task.id, text: input.value.trim() });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), go()));
    parts.push(input, h('div', { class: 'row' }, h('button', { class: 'primary', onclick: go }, t('as_send')), h('button', { class: 'dk', onclick: () => send({ id: task.id, dontKnow: true }) }, t('as_dont_know'))));
    pendingKeys.Enter = go;
  } else {
    (task.options || []).forEach((o, i) => {
      const pick = () => send({ id: task.id, choice: i });
      parts.push(h('button', { class: 'big', onclick: pick, autofocus: i === 0 && task.type !== 'listening' ? '' : null }, h('span', { class: 'k' }, i + 1), o));
      pendingKeys[String(i + 1)] = pick;
    });
    parts.push(h('div', { class: 'row' }, h('button', { class: 'dk', onclick: () => send({ id: task.id, dontKnow: true }) }, t('as_dont_know'))));
  }
  pendingKeys['0'] = () => send({ id: task.id, dontKnow: true });
  screen(parts);
}

// ---- speaking: voice is optional, typing always works
let mic = null; // {stream, cap, frames, timer}
async function startRec(onStop) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  const frames = [];
  const cap = new PcmCapture(stream, (f) => frames.push(f));
  await cap.start();
  mic = { stream, cap, frames, onStop, timer: setTimeout(() => stopRec(), 60000) };
}
async function stopRec(discard = false) {
  if (!mic) return;
  const m = mic;
  mic = null;
  clearTimeout(m.timer);
  await m.cap.stop();
  m.stream.getTracks().forEach((tr) => tr.stop());
  if (!discard) m.onStop(m.frames);
}

function speakingScreen(task, top) {
  const area = h('textarea', { class: 'answer hidden', placeholder: t('as_type_ph') });
  const sendText = h('button', { class: 'primary hidden', onclick: () => area.value.trim() && send({ id: task.id, text: area.value.trim() }) }, t('as_send'));
  const label = h('p', { class: 'mic-label' }, t('as_rec_start'));
  const micBtn = h('button', { class: 'mic', title: t('as_rec_start') }, '🎤');
  const write = () => {
    area.classList.remove('hidden');
    sendText.classList.remove('hidden');
    area.focus();
  };
  const noMic = (msg) => {
    micBtn.classList.add('hidden');
    label.textContent = msg || t('as_no_mic');
    write();
  };
  micBtn.onclick = async () => {
    if (busy) return;
    if (mic) return stopRec();
    try {
      await startRec(async (frames) => {
        micBtn.classList.remove('rec');
        if (frames.length < 25) return (label.textContent = t('as_rec_start'));
        label.textContent = t('as_rec_wait');
        busy = true;
        try {
          const r = await api(`/transcribe?source=mic&lang=${target()}`, null, { raw: encodeWav(frames), timeoutMs: 90000 });
          busy = false;
          if (!r.text || !r.text.trim()) return (label.textContent = t('as_rec_start'));
          label.textContent = '«' + r.text.trim() + '»';
          send({ id: task.id, text: r.text.trim(), voice: true });
        } catch (e) {
          busy = false;
          noMic(t('as_err') + e.message);
        }
      });
      micBtn.classList.add('rec');
      label.textContent = t('as_rec_stop');
    } catch {
      noMic();
    }
  };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) setTimeout(() => noMic(), 0);
  screen(
    top,
    h('p', { class: 'q' }, task.hint || t('as_speak_hint')),
    audioBlock(task),
    h('p', { class: 'sentence' }, task.prompt),
    micBtn, label, area,
    h('div', { class: 'row' },
      sendText,
      h('button', { class: 'dk', onclick: write }, t('as_write_instead')),
      h('button', { class: 'dk', onclick: () => send({ id: task.id, skip: true }) }, t('as_skip')),
      h('button', { class: 'dk', onclick: () => send({ id: task.id, skip: true, skipAll: true }) }, t('as_skip_voice'))
    )
  );
  keys.Enter = () => (area.classList.contains('hidden') ? micBtn.click() : sendText.click());
}

async function send(payload) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('#card button').forEach((b) => (b.disabled = true));
  player.stop();
  try {
    const r = await api('/assess/answer', langs(payload), { timeoutMs: 150000 });
    if (r.done) {
      inTest = false;
      setProgress(r.progress, false);
      notify();
      return resultScreen(r.result, r.reaction);
    }
    busy = false;
    render(r.next, r.progress, r.reaction, r.fact);
  } catch (e) {
    document.querySelectorAll('#card button').forEach((b) => (b.disabled = false));
    $('card').append(errorBox(e));
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------- stop / leave
async function stop() {
  if (!inTest || busy) return;
  busy = true;
  try {
    const r = await api('/assess/pause', langs({ reason: 'pause' }));
    inTest = false;
    setProgress(r.progress, false);
    notify();
    const again = h('button', { class: 'primary', onclick: resume }, t('as_continue'));
    if (r.preliminary) return resultScreen(r.preliminary, t('as_paused'), again);
    screen(h('h1', {}, t('as_paused')), h('div', { class: 'row' }, again, h('button', { class: 'secondary', onclick: () => window.close() }, t('as_close'))));
  } catch (e) {
    $('card').append(errorBox(e));
  } finally {
    busy = false;
  }
}

// Closing the tab mid-test: the server keeps the progress and logs where people leave.
function onLeave() {
  if (!inTest) return;
  try {
    navigator.sendBeacon(S.server + '/assess/pause', JSON.stringify(langs({ reason: 'abandon' })));
  } catch {}
}

// ---------------------------------------------------------------- result
function resultScreen(res, note, extraBtn) {
  const skills = ['listening', 'vocabulary', 'grammar', 'speaking'];
  const rows = skills.map((s) => {
    const k = res.skills[s] || {};
    const w = k.value ? Math.round((k.value / 6) * 100) : 0;
    return h('div', { class: 'skill' + (k.tested === false ? ' untested' : '') },
      h('span', {}, t('as_skill_' + s), k.tested === false ? h('span', { class: 'note' }, ' · ' + t('as_not_tested')) : null),
      h('span', { class: 'bar' }, h('i', { style: `width:${w}%` })),
      h('b', {}, k.label || '—'));
  });
  const done = () => window.close();
  screen(
    note ? h('div', { class: 'react' }, note) : null,
    h('h1', {}, (res.partial ? t('as_prelim') + ': ' : '') + t('as_result')),
    h('div', { class: 'hero' }, h('span', { class: 'lv' }, res.overall), h('span', { class: 'note' }, t('as_overall'))),
    h('div', { class: 'skills' }, rows),
    res.changes && res.changes.length ? [h('h3', {}, t('as_changed')), h('ul', { class: 'list' }, res.changes.map((c) => h('li', {}, `${t('as_skill_' + c.skill)}: ${c.from} → ${c.to}`)))] : null,
    res.strengths && res.strengths.length ? [h('h3', {}, t('as_strengths')), h('ul', { class: 'list' }, res.strengths.map((s) => h('li', {}, s)))] : null,
    res.growth && res.growth.length ? [h('h3', {}, t('as_growth')), h('ul', { class: 'list' }, res.growth.map((s) => h('li', {}, s)))] : null,
    res.next ? h('p', { class: 'sub', style: 'margin-top:18px' }, res.next) : null,
    h('div', { class: 'row' },
      extraBtn || null,
      h('button', { class: extraBtn ? 'secondary' : 'primary', autofocus: '', onclick: done }, t('as_done_btn')),
      h('button', { class: 'secondary', onclick: () => { notify({ openProgress: true }); window.close(); } }, t('as_progress_btn'))
    )
  );
  keys.Enter = extraBtn ? () => extraBtn.click() : done;
}

// ---------------------------------------------------------------- keyboard
function onKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  // text fields handle their own keys (Enter in the one-line answer submits, in the long answer it is a new line)
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  const fn = keys[e.key];
  if (!fn) return;
  if (e.key === 'Enter' && e.target && e.target.tagName === 'BUTTON' && e.target.closest('#card')) return; // native click
  e.preventDefault();
  fn();
}

main();
