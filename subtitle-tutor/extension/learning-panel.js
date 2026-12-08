// Side panel part of the learning module: level chip, first-run "let's get to know each other" card,
// re-check offers, "new for you" words in the subtitle line, video fit chip, practice time, "My progress".
import { getLang, t } from './i18n.js';

const SKILLS = ['listening', 'vocabulary', 'grammar', 'speaking'];
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const label = (x) => {
  if (x == null) return '—';
  const b = Math.floor(Math.max(1, Math.min(6, x)) + 1e-9);
  return LEVELS[b - 1] + (x - b >= 0.5 && b < 6 ? '+' : '');
};
const norm = (w) => String(w || '').toLowerCase().replace(/ё/g, 'е').replace(/[’`]/g, "'").replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * ctx: {api, banner, clearBanner, addMsg, nativeLang, targetLang, cur, now, videoLang, activeTranscript, server, features}
 */
export function createLearning(ctx) {
  const $ = (id) => document.getElementById(id);
  let state = null; // /learning/profile response
  let watchSummary;
  let watchServer;
  let profileRequest = 0;
  let changingLevel = false;
  let firstDismissed = false;
  let shownOffer = null;
  const langs = (extra = {}) => ({ targetLang: ctx.targetLang(), nativeLang: ctx.nativeLang(), ...extra });
  const qs = () => `?targetLang=${ctx.targetLang()}&nativeLang=${ctx.nativeLang()}`;
  const tested = () => state && state.profile && ['test', 'recheck', 'partial', 'passive'].includes(state.profile.source);

  function openAssessment(kind) {
    const { assessment, recheck } = ctx.features();
    const k = kind || (tested() && recheck ? 'recheck' : 'initial');
    if (!assessment || (k === 'recheck' && !recheck)) return;
    chrome.tabs.create({ url: chrome.runtime.getURL(`assess.html?kind=${k}`) });
  }

  // ---------------------------------------------------------------- profile, banners
  function renderLevel() {
    const level = $('sLevel');
    const value = state?.profile?.overallValue;
    level.value = value == null ? '' : value < 2.75 ? 'simple' : value < 4 ? 'subs' : 'nosubs';
    level.disabled = !state || changingLevel;
  }

  async function changeLevel() {
    const body = langs({ choice: $('sLevel').value, force: true });
    const server = ctx.server();
    changingLevel = true;
    $('sLevel').disabled = true;
    try {
      await ctx.api('/learning/self', body);
      await refresh();
    } catch (e) {
      if (server === ctx.server() && body.targetLang === ctx.targetLang()) ctx.addMsg('system', t('error') + e.message);
    } finally {
      changingLevel = false;
      renderLevel();
    }
  }

  async function refresh() {
    const request = ++profileRequest;
    let result;
    try {
      result = await ctx.api('/learning/profile' + qs(), undefined, { timeoutMs: 8000 });
    } catch {
      return;
    }
    if (request !== profileRequest) return;
    state = result;
    renderLevel();
    const p = state.profile;
    const { assessment, recheck } = ctx.features();
    const chip = $('lvlChip');
    chip.classList.toggle('hidden', !assessment || !p);
    if (p) {
      chip.querySelector('b').textContent = p.overall;
      chip.title = SKILLS.map((s) => `${t('as_skill_' + s)}: ${p.skills[s].label}`).join('\n');
    }
    renderBanners();
    if (assessment && recheck && state.lastChange) {
      const list = state.lastChange.changes.map((c) => `${t('as_skill_' + c.skill)} ${c.from} → ${c.to}`).join(', ');
      ctx.addMsg('system', '🎉 ' + t('lv_changed', { list }));
      ctx.api('/learning/offer', langs({ kind: 'change', action: 'seen' })).catch(() => {});
    }
  }

  function renderBanners() {
    const s = state;
    const { assessment, recheck } = ctx.features();
    ctx.clearBanner('learn');
    ctx.clearBanner('learnRe');
    if (!s || !assessment) return;
    if (s.test?.inProgress && (s.test.kind !== 'recheck' || recheck)) {
      ctx.banner('learn', t('lv_resume', { m: s.test.progress.remainingMin }), 'info', [
        { label: t('as_continue'), fn: () => openAssessment(s.test.kind === 'recheck' ? 'recheck' : 'initial') },
        { label: '✕', fn: () => ctx.clearBanner('learn') },
      ]);
      return;
    }
    if (!s.profile) {
      if (firstDismissed) return;
      ctx.banner('learn', t('lv_first'), 'info', [
        { label: t('as_go'), fn: () => openAssessment('initial') },
        { label: t('as_quick'), fn: quickInline },
        { label: '✕', fn: () => { firstDismissed = true; ctx.clearBanner('learn'); } },
      ]);
      return;
    }
    if (!recheck) return;
    const r = s.recheck || {};
    const later = (kind, action) => () => {
      ctx.clearBanner('learnRe');
      ctx.api('/learning/offer', langs({ kind, action })).catch(() => {});
      if (state.recheck) state.recheck = {};
    };
    if (r.offer) {
      if (shownOffer !== r.offer.reason) {
        shownOffer = r.offer.reason;
        ctx.api('/learning/offer', langs({ kind: 'recheck', action: 'shown' })).catch(() => {});
      }
      ctx.banner('learnRe', r.offer.text, 'info', [{ label: t('lv_check'), fn: () => openAssessment('recheck') }, { label: t('lv_later'), fn: later('recheck', 'later') }]);
    } else if (r.due) {
      ctx.banner('learnRe', t('lv_due'), 'info', [{ label: t('lv_check'), fn: () => openAssessment('recheck') }, { label: t('lv_later'), fn: later('recheck', 'later') }]);
    } else if (r.fullTestOffer) {
      ctx.banner('learnRe', t('lv_full'), 'info', [{ label: t('as_go'), fn: () => openAssessment('initial') }, { label: t('as_later'), fn: later('fullTest', 'offered') }]);
    }
  }

  // "Start right away": three statements right in the panel.
  function quickInline() {
    const pick = (choice) => async () => {
      try {
        await ctx.api('/learning/self', langs({ choice }));
        ctx.addMsg('system', t('as_self_done'));
        await refresh();
      } catch (e) {
        ctx.addMsg('system', t('error') + e.message);
      }
    };
    ctx.banner('learn', t('as_quick_q'), 'info', [
      { label: t('as_self_simple'), fn: pick('simple') },
      { label: t('as_self_subs'), fn: pick('subs') },
      { label: t('as_self_nosubs'), fn: pick('nosubs') },
    ]);
  }

  // ---------------------------------------------------------------- "new for you" words in the subtitle line
  const markCache = new Map();
  async function markSubline(box, text) {
    if (!state || !state.profile || !text || ctx.videoLang() !== ctx.targetLang()) return;
    let words = markCache.get(text);
    if (!words) {
      try {
        const r = await ctx.api('/learning/mark', langs({ lines: [text], lang: ctx.targetLang() }), { timeoutMs: 4000 });
        words = r.words[0] || [];
      } catch {
        return;
      }
      markCache.set(text, words);
      if (markCache.size > 400) markCache.delete(markCache.keys().next().value);
    }
    if (!words.length || box.dataset.text !== text) return;
    const set = new Set(words);
    for (const w of box.querySelectorAll('.w')) {
      if (set.has(norm(w.textContent))) {
        w.classList.add('new');
        w.title = t('lv_new_word');
      }
    }
  }

  // ---------------------------------------------------------------- video fit
  const fitDone = new Map(); // videoId -> number of lines the verdict was computed from
  let fitShownFor = null;
  async function fitTick() {
    const ts = ctx.cur();
    const chip = $('fitChip');
    const ok = ts && ts.videoId && state && state.profile && ctx.videoLang() === ctx.targetLang();
    if (!ok || fitShownFor !== ts.videoId) chip.classList.add('hidden');
    const tr = ok && ctx.activeTranscript();
    if (!tr) return;
    const n = tr.lines.length;
    const prev = fitDone.get(ts.videoId);
    // recompute while the transcript grows (live recognition), then leave it
    if (n < 25 || (prev && n < prev * 1.5)) return;
    fitDone.set(ts.videoId, n);
    try {
      const lines = tr.lines.slice(0, 2000).map((l) => ({ start: l.start, end: l.end, text: l.text }));
      const frame = ts.frames && ts.frames.get(ts.mainFrame);
      const { fit } = await ctx.api('/learning/fit', langs({ lang: ctx.targetLang(), lines, videoId: ts.videoId, channelId: frame && frame.channelId, channel: frame && frame.channel }), { timeoutMs: 8000 });
      if (!fit || (ctx.cur() || {}).videoId !== ts.videoId) return;
      const icon = { easy: '🟢', good: '🎯', challenging: '🟠', hard: '🔴' }[fit.verdict];
      chip.innerHTML = `${icon} <b>${esc(t('fit_' + fit.verdict))}</b>`;
      chip.title = t('fit_' + fit.verdict); // verdict word only, no advice text
      chip.classList.remove('hidden');
      fitShownFor = ts.videoId;
    } catch {}
  }

  // ---------------------------------------------------------------- practice time
  function practiceTick() {
    const ts = ctx.cur();
    const n = ctx.now();
    if (!ts || !ts.videoId || !n || n.paused) return;
    const tr = ctx.activeTranscript();
    ctx.api('/learning/practice', langs({ seconds: 60, lang: ctx.videoLang(), subs: !!tr && tr.source !== 'asr' }), { timeoutMs: 5000 }).catch(() => {});
  }

  // ---------------------------------------------------------------- "My progress"
  function renderWatchSummary() {
    const format = new Intl.NumberFormat(getLang(), { maximumFractionDigits: 2 });
    const text = watchSummary && watchServer === ctx.server() ? t('pr_watch', {
      total: format.format(watchSummary.enHours),
      week: format.format(watchSummary.weekEnHours),
      share: Math.round(watchSummary.enShare * 100),
    }) : '';
    for (const id of ['footerWatchSummary', 'progressWatchSummary']) {
      const line = $(id);
      if (!line) continue;
      line.textContent = text;
      line.classList.toggle('hidden', !text);
    }
  }

  async function refreshWatchSummary() {
    const server = ctx.server();
    try {
      const summary = await ctx.api('/journal/summary', undefined, { timeoutMs: 8000 });
      if (server !== ctx.server()) return;
      watchSummary = summary;
      watchServer = server;
    } catch {}
    renderWatchSummary();
  }

  function chart(history) {
    const pts = history.filter((h) => SKILLS.some((s) => h[s] != null));
    if (!pts.length) return '';
    const W = 340, H = 170, L = 30, R = 10, T = 10, B = 22;
    const t0 = pts[0].at, t1 = pts[pts.length - 1].at;
    const x = (at) => (t1 === t0 ? L + (W - L - R) / 2 : L + ((at - t0) / (t1 - t0)) * (W - L - R));
    const y = (v) => T + (1 - (v - 1) / 5) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="pchart" role="img" aria-label="${esc(t('pr_chart'))}">`;
    LEVELS.forEach((n, i) => {
      const yy = y(i + 1);
      svg += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${L - 6}" y="${yy + 3.5}" class="axis" text-anchor="end">${n}</text>`;
    });
    const d = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    svg += `<text x="${L}" y="${H - 6}" class="axis">${d(t0)}</text>`;
    if (t1 !== t0) svg += `<text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">${d(t1)}</text>`;
    SKILLS.forEach((s, i) => {
      const ps = pts.filter((h) => h[s] != null);
      if (!ps.length) return;
      const path = ps.map((h, j) => `${j ? 'L' : 'M'}${x(h.at).toFixed(1)},${y(h[s]).toFixed(1)}`).join('');
      svg += `<path d="${path}" class="ln s${i + 1}"/>`;
      for (const h of ps) svg += `<circle cx="${x(h.at).toFixed(1)}" cy="${y(h[s]).toFixed(1)}" r="4" class="pt s${i + 1}"><title>${esc(t('as_skill_' + s))}: ${label(h[s])} · ${d(h.at)}</title></circle>`;
    });
    return svg + '</svg>';
  }

  // Journal: per-channel verdict words (no advice texts) and the number of days the channel was revisited.
  function backWord(n) {
    if (getLang() !== 'ru') return t('pr_back', { n });
    const m10 = n % 10, m100 = n % 100;
    return t('pr_back', { n: n + ' ' + (m10 === 1 && m100 !== 11 ? 'день' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'дня' : 'дней') });
  }
  function fitLines(channels) {
    const rows = (channels || []).map((c) => {
      const fit = ['easy', 'good', 'challenging', 'hard'].filter((v) => c.fit[v]).map((v) => `${t('fit_' + v).toLowerCase()} ×${c.fit[v]}`).join(', ');
      const back = c.days >= 2 ? backWord(c.days) : '';
      return fit || back ? `<li><b>${esc(c.name)}</b>: ${esc([fit, back].filter(Boolean).join(' · '))}</li>` : '';
    }).join('');
    return rows ? `<h3>${esc(t('pr_channels'))}</h3><ul class="plist">${rows}</ul>` : '';
  }

  // Repeat journal (Task 12): «<title>: было N меток → стало M», bare numbers, as the server words it.
  function repeatLines(lines) {
    const rows = (Array.isArray(lines) ? lines : []).filter((line) => typeof line === 'string' && line).map((line) => {
      const parts = getLang() === 'ru' ? null : /^(.*): было (\d+)\D*→ стало (\d+)/.exec(line);
      const text = parts ? t('pr_repeat_line', { title: parts[1] === 'повтор' ? 'repeat' : parts[1], was: parts[2], now: parts[3] }) : line;
      return `<li class="repeat-line">${esc(text)}</li>`;
    }).join('');
    return rows ? `<h3>${esc(t('pr_repeats'))}</h3><ul class="plist">${rows}</ul>` : '';
  }

  async function openProgress() {
    const box = $('progress');
    box.classList.remove('hidden');
    const header = `<div class="settings-head"><h2>${esc(t('pr_title'))}</h2><button class="icon" id="prClose">✕</button></div><div id="progressWatchSummary" class="watch-summary hidden"></div>`;
    box.innerHTML = header + '<div>…</div>';
    $('prClose').onclick = () => box.classList.add('hidden');
    renderWatchSummary();
    let g;
    const repeats = ctx.api('/repeat/journal', undefined, { timeoutMs: 8000 }).catch(() => null);
    try {
      g = await ctx.api('/learning/progress' + qs(), undefined, { timeoutMs: 8000 });
    } catch (e) {
      box.lastElementChild.textContent = t('error') + e.message;
      return;
    }
    const p = g.profile;
    const { assessment, recheck } = ctx.features();
    const kindName = (k) => t('pr_kind_' + (k === 'test' ? 'initial' : k));
    const last = p ? Object.fromEntries(SKILLS.map((s) => [s, p.skills[s].label])) : {};
    let html = header;
    const j = g.journal;
    const hrs = (x) => String(Math.round(x * 10) / 10);
    const tile = (name, value, sub) => `<div class="tile"><span>${esc(t(name))}</span><b>${esc(value)}</b>${sub ? `<i>${esc(sub)}</i>` : ''}</div>`;
    html += '<div class="tiles">' +
      (assessment ? tile('pr_level', p ? p.overall : '—') : '') +
      (j ? tile('pr_en_hours', hrs(j.enHours), hrs(j.weekEnHours) + ' ' + t('pr_week')) +
        tile('pr_share', Math.round(j.enShare * 100) + '%', Math.round(j.weekEnShare * 100) + '% ' + t('pr_week')) +
        tile('pr_reading', hrs(j.readingHours)) +
        tile('pr_topics', j.topics) +
        tile('pr_density', j.markDensity == null ? '—' : j.markDensity, t('pr_density_note')) +
        tile('pr_pool', j.pool.active + ' / ' + j.pool.retired, t('pr_pool_note')) : '') + '</div>';
    if (j) html += fitLines(j.channels);
    html += repeatLines((await repeats)?.lines);
    if (assessment && !p) html += `<p class="hint">${esc(t('pr_empty'))}</p>`;
    if (assessment && g.history.length) {
      html += `<h3>${esc(t('pr_chart'))}</h3><div class="legend">` +
        SKILLS.map((s, i) => `<span><i class="sw s${i + 1}"></i>${esc(t('as_skill_' + s))} <b>${esc(last[s] || '')}</b></span>`).join('') + '</div>' + chart(g.history);
      html += `<details><summary>${esc(t('pr_history'))}</summary><table class="ptable"><tr><th>${esc(t('pr_date'))}</th><th></th><th>Σ</th>` +
        SKILLS.map((s) => `<th title="${esc(t('as_skill_' + s))}">${esc(t('as_skill_' + s).slice(0, 4))}</th>`).join('') + '</tr>' +
        g.history.slice().reverse().map((h) => `<tr><td>${new Date(h.at).toLocaleDateString()}</td><td>${esc(kindName(h.kind))}</td><td>${label(h.overall)}</td>${SKILLS.map((s) => `<td>${label(h[s])}</td>`).join('')}</tr>`).join('') +
        '</table></details>';
    }
    if (assessment) html += `<h3>${esc(t('pr_resolved'))}</h3>` + (g.resolvedMistakes.length
      ? '<ul class="plist">' + g.resolvedMistakes.map((m) => `<li><b>${esc(m.category)}</b>: <s>${esc(m.example.wrong)}</s> → ${esc(m.example.right)}</li>`).join('') + '</ul>'
      : `<p class="hint">${esc(t('pr_none_resolved'))}</p>`);
    if (assessment && g.currentMistakes.length) html += `<h3>${esc(t('pr_working'))}</h3><ul class="plist">` + g.currentMistakes.map((m) => `<li><b>${esc(m.category)}</b> (${m.count}): ${esc(m.example.wrong)} → ${esc(m.example.right)}</li>`).join('') + '</ul>';
    if (assessment && g.words.recentLearned.length) html += `<p class="hint">${esc(g.words.recentLearned.join(', '))}</p>`;
    html += `<div class="pbtns"><button id="prExport" class="wide">${esc(t('pr_export'))}</button>` +
      (assessment && recheck && p ? `<button id="prReassess" class="wide">${esc(t('pr_reassess'))}</button>` : '') +
      (assessment ? `<button id="prFull" class="wide">${esc(t(p ? 'pr_full' : 'as_go'))}</button>` : '') + '</div>';
    box.innerHTML = html;
    renderWatchSummary();
    $('prClose').onclick = () => box.classList.add('hidden');
    $('prExport').onclick = exportMd;
    if ($('prReassess')) $('prReassess').onclick = () => openAssessment(tested() ? 'recheck' : 'initial');
    if ($('prFull')) $('prFull').onclick = () => openAssessment('initial');
  }

  async function exportMd() {
    try {
      const r = await fetch(ctx.server() + '/learning/export.md' + qs());
      const text = await r.text();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
      a.download = `subtitle-tutor-progress-${ctx.targetLang()}-${new Date().toISOString().slice(0, 10)}.md`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
    } catch (e) {
      ctx.addMsg('system', t('error') + e.message);
    }
  }

  function onMessage(msg) {
    if (msg.type !== 'learning:updated') return false;
    refresh();
    if (msg.openProgress) openProgress();
    return true;
  }

  function start() {
    $('sLevel').onchange = changeLevel;
    $('lvlChip').onclick = openProgress;
    $('btnProgress').onclick = openProgress;
    refresh();
    setInterval(refresh, 5 * 60 * 1000);
    refreshWatchSummary();
    setInterval(refreshWatchSummary, 5 * 60 * 1000);
    setInterval(practiceTick, 60 * 1000);
    setInterval(fitTick, 10 * 1000);
  }

  // the language pair changed: everything refers to the other profile now
  function reset() {
    state = null;
    renderLevel();
    renderBanners();
    $('lvlChip').classList.add('hidden');
    fitDone.clear();
    markCache.clear();
    fitShownFor = null;
    shownOffer = null;
    refresh();
    refreshWatchSummary();
  }

  return { start, refresh, openAssessment, markSubline, openProgress, onMessage, reset, renderWatchSummary };
}
