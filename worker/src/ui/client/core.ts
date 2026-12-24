/** Client runtime shared by both views. Plain JS shipped as text: no template literals inside. */
export const CORE_JS = String.raw`
// ---- core: helpers, theme, menus, toasts, api, store, router, keys ----
var BOOT = JSON.parse(document.getElementById('boot').textContent);
var Q = BOOT.query || '';
var REPO = BOOT.repo || '';

function h(tag, attrs) {
  var el = document.createElement(tag);
  var a = attrs || {};
  for (var k in a) {
    var v = a[k];
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
  return el;
}
function append(el, kid) {
  if (kid == null || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach(function (k) { append(el, k); }); return; }
  el.append(kid instanceof Node ? kid : String(kid));
}
var ICONS = {
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  pr: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/>',
  rerun: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  err: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  download: '<path d="M12 4v10"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 19h15"/>',
  term: '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2"/>',
  stop: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  arrowdown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
};
function icon(name) {
  var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name] || '';
  return s;
}
var LABEL = { failure: '失败', success: '通过', running: '运行中', queued: '排队', pending: '未开始', skipped: '跳过', cancelled: '已取消' };
var RANK = { failure: 0, running: 1, queued: 2, pending: 3, cancelled: 4, success: 5, skipped: 6 };
function sortJobs(jobs) { return jobs.slice().sort(function (a, b) { return RANK[a.result] - RANK[b.result]; }); }
function unfinished(job) { return job.result === 'running' || job.result === 'queued' || job.result === 'pending'; }
function dur(ms) {
  if (ms == null || ms < 0) return '';
  var s = Math.round(ms / 1000), m = Math.floor(s / 60);
  return m ? m + 'm' + String(s % 60).padStart(2, '0') + 's' : s + 's';
}
function jobDur(job, now) {
  if (job.result === 'queued') return '等 ' + dur(now - job.createdAt);
  if (job.result === 'skipped') return 'scope 跳过';
  var start = job.startedAt || job.createdAt;
  if (!start) return '';
  return dur((job.finishedAt || now) - start);
}
function clock(ms) { return ms ? new Date(ms).toTimeString().slice(0, 8) : '—'; }
function plain(text) { return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, ''); }
function withQuery(path, extra) {
  var sep = path.indexOf('?') === -1 ? '?' : '&';
  var q = Q ? Q.replace(/^\?/, '') : '';
  var parts = [q, extra || ''].filter(Boolean).join('&');
  return parts ? path + sep + parts : path;
}
function runUrl() { return location.origin + '/r/' + BOOT.sha + Q; }
function lineUrl(job, n) { return runUrl() + '#job=' + encodeURIComponent(job) + (n ? '&L=' + n : ''); }

// theme: system / light / dark, remembered per browser
var THEME_KEY = 'ci-viewer-appearance';
function themeChoice() { try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (e) { return 'system'; } }
function applyTheme() {
  var c = themeChoice();
  var dark = c === 'dark' || (c === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.appearance = dark ? 'dark' : 'light';
  document.querySelectorAll('[data-theme-icon]').forEach(function (b) { b.replaceChildren(icon(c === 'system' ? 'monitor' : c === 'light' ? 'sun' : 'moon')); b.title = '外观：' + ({ system: '跟随系统', light: '亮', dark: '暗' })[c] + '（⇧D 切换）'; });
}
function cycleTheme() {
  var next = { system: 'light', light: 'dark', dark: 'system' }[themeChoice()];
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  applyTheme();
  toast('外观：' + ({ system: '跟随系统', light: '亮', dark: '暗' })[next]);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
function themeButton() { var b = h('button', { class: 'icon', type: 'button', 'data-theme-icon': true, onclick: cycleTheme, 'aria-label': '切换外观' }); setTimeout(applyTheme); return b; }

// toasts and menus
var toastTimer = 0;
function toast(text, opts) {
  var o = opts || {};
  document.querySelectorAll('.toast').forEach(function (t) { t.remove(); });
  var t = h('div', { class: 'toast' + (o.bad ? ' bad' : ''), role: 'status' }, text, o.action ? h('button', { class: 'btn ghost', type: 'button', onclick: function () { t.remove(); o.action.run(); } }, o.action.label) : null);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.remove(); }, o.bad ? 8000 : 3000);
}
var openPop = null;
function closeMenu() { if (openPop) { openPop.remove(); openPop = null; } }
function openMenu(anchor, items, align) {
  closeMenu();
  var pop = h('div', { class: 'pop', role: 'menu' });
  items.forEach(function (it) {
    if (it === 'hr') return pop.append(h('div', { class: 'hr' }));
    if (it.cap) return pop.append(h('div', { class: 'cap', text: it.cap }));
    var b = h(it.href ? 'a' : 'button', { class: 'mi' + (it.warn ? ' warn' : ''), role: 'menuitem', type: it.href ? null : 'button', href: it.href || null, target: it.href ? '_blank' : null, rel: it.href ? 'noopener' : null, disabled: it.disabled || false,
      onclick: function () { closeMenu(); if (it.run) it.run(); } }, it.icon ? icon(it.icon) : null, it.label, it.hint ? h('span', { class: 'r', text: it.hint }) : null);
    pop.append(b);
  });
  document.body.append(pop);
  var r = anchor.getBoundingClientRect();
  pop.style.top = (r.bottom + 4) + 'px';
  if (align === 'left') pop.style.left = r.left + 'px'; else pop.style.right = (innerWidth - r.right) + 'px';
  openPop = pop;
  var first = pop.querySelector('.mi:not([disabled])'); if (first) first.focus();
}
document.addEventListener('mousedown', function (e) { if (openPop && !openPop.contains(e.target)) closeMenu(); });
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done || '已复制'); } catch (e) { toast('复制失败：浏览器不允许访问剪贴板', { bad: true }); }
}

// api and store
var store = { state: null, error: null, subs: [] };
function subscribe(fn) { store.subs.push(fn); }
async function refresh() {
  try {
    var res = await fetch(withQuery('/r/' + BOOT.sha + '/state'), { cache: 'no-store' });
    if (!res.ok) throw new Error('state ' + res.status);
    store.state = await res.json();
    store.error = null;
  } catch (e) { store.error = String(e.message || e); }
  store.subs.forEach(function (fn) { fn(store.state); });
  schedule();
}
var pollTimer = 0;
function schedule() {
  clearTimeout(pollTimer);
  var s = store.state;
  var busy = !s || s.jobs.some(unfinished);
  if (busy && !document.hidden) pollTimer = setTimeout(refresh, 5000);
}
document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
function jobById(id) { return store.state && store.state.jobs.find(function (j) { return j.id === id; }); }

async function act(path, extra, ok) {
  try {
    var res = await fetch(withQuery(path, extra), { method: 'POST' });
    if (!res.ok) throw new Error(res.status + ' ' + (await res.text()));
    var body = await res.json();
    toast(ok(body));
  } catch (e) {
    toast('操作失败：' + (e.message || e), { bad: true, action: { label: '重试', run: function () { act(path, extra, ok); } } });
  }
  refresh();
}
function rerun(mode, job) {
  return act('/rerun/' + BOOT.sha, 'mode=' + mode + (job ? '&job=' + encodeURIComponent(job) : ''), function (b) {
    return '已重跑 ' + b.started + ' 个任务' + (b.cancelled ? '（先取消了 ' + b.cancelled + ' 个进行中的任务）' : '');
  });
}
function cancelJobs(job) {
  return act('/cancel/' + BOOT.sha, 'job=' + encodeURIComponent(job || 'all'), function (b) { return '已取消 ' + b.cancelled + ' 个任务的 check；已经在跑的 runner 会跑完，结果不再计入'; });
}
function rerunMenu(anchor, current) {
  var jobs = (store.state && store.state.jobs) || [];
  var failed = jobs.filter(function (j) { return j.result === 'failure'; }).length;
  var busy = jobs.filter(unfinished).length;
  openMenu(anchor, [
    { cap: '重跑' },
    { icon: 'rerun', label: '重跑失败的任务', hint: failed + ' 个', disabled: !failed, run: function () { rerun('failed'); } },
    current ? { icon: 'rerun', label: '重跑当前任务', hint: current.name, run: function () { rerun('job', current.id); } } : null,
    { icon: 'rerun', label: '重跑全部', hint: busy ? '会先取消 ' + busy + ' 个进行中' : jobs.length + ' 个', warn: busy > 0, run: function () { rerun('all'); } },
    'hr',
    { cap: '停止' },
    current && unfinished(current) ? { icon: 'stop', label: '取消当前任务', hint: current.name, warn: true, run: function () { cancelJobs(current.id); } } : null,
    { icon: 'stop', label: '取消进行中的任务', hint: busy + ' 个 · 只关闭 check', warn: true, disabled: !busy, run: function () { cancelJobs('all'); } },
  ].filter(Boolean));
}
function rerunButton(current) {
  var jobs = (store.state && store.state.jobs) || [];
  var failed = jobs.filter(function (j) { return j.result === 'failure'; }).length;
  // Split button: the main half reruns what failed, the chevron holds every other choice.
  var wrap = h('span', { class: 'split' });
  var more = h('button', { class: 'btn primary', type: 'button', 'aria-haspopup': 'menu', 'aria-label': '更多重跑和取消选项' }, icon('down'));
  more.addEventListener('click', function () { rerunMenu(wrap, current); });
  var main = failed
    ? h('button', { class: 'btn primary', type: 'button', onclick: function () { rerun('failed'); } }, icon('rerun'), '重跑失败 (' + failed + ')')
    : h('button', { class: 'btn primary', type: 'button', onclick: function () { rerunMenu(wrap, current); } }, icon('rerun'), '重跑');
  wrap.append(main, more);
  return wrap;
}
function prButton(run) {
  return run.pr && REPO ? h('a', { class: 'btn', href: 'https://github.com/' + REPO + '/pull/' + run.pr, target: '_blank', rel: 'noopener' }, icon('pr'), 'PR') : null;
}
function elapsed(state) {
  var now = Date.now();
  var jobs = state.jobs;
  var start = state.run.startedAt;
  if (!start) return null;
  if (jobs.some(unfinished)) return h('span', { class: 'live', text: '运行中 ' + dur(now - start) });
  var end = Math.max.apply(null, jobs.map(function (j) { return j.finishedAt || 0; }));
  return h('span', { class: 'done-time', text: '用时 ' + dur(end - start) });
}

// router and keys
var views = {};
var current = { name: null, params: {} };
function parseHash() {
  var p = new URLSearchParams(location.hash.slice(1));
  return { job: p.get('job'), line: Number(p.get('L')) || 0 };
}
function route() {
  closeMenu();
  var p = parseHash();
  var name = p.job ? 'log' : 'overview';
  if (current.name && current.name !== name && views[current.name].leave) views[current.name].leave();
  current = { name: name, params: p };
  views[name].enter(p);
}
addEventListener('hashchange', route);
function go(job, line) { location.hash = job ? 'job=' + encodeURIComponent(job) + (line ? '&L=' + line : '') : ''; }
addEventListener('keydown', function (e) {
  var t = e.target;
  var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if (e.key === 'Escape' && openPop) { closeMenu(); return; }
  if (!typing && e.shiftKey && e.key.toLowerCase() === 'd' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); cycleTheme(); return; }
  var v = views[current.name];
  if (v && v.key) v.key(e, typing);
});
`;
