/** The log view: chrome, loading, live streaming, waiting state, older attempts. Plain JS shipped as text. */
export const LOGVIEW_JS = String.raw`
// ---- log view: one job, full width ----
var LV = { job: null, key: null, doc: null, ws: null, parsed: null, err: -1, wrap: true, follow: true, attempt: null, sel: -1, live: false, streamed: false, offset: 0, retry: 0, retryTimer: 0, parseTimer: 0, el: {} };
function lvJob() { return jobById(LV.job); }
function lvClose() {
  if (LV.ws) { LV.ws.onclose = null; LV.ws.close(); LV.ws = null; }
  LV.live = false;
  clearTimeout(LV.parseTimer); clearTimeout(LV.retryTimer);
}
function lvTop(state, job) {
  var jobs = sortJobs(state.jobs);
  var failed = jobs.filter(function (j) { return j.result === 'failure'; });
  var shown = failed.slice();
  if (job && shown.indexOf(job) === -1) shown.push(job);
  var others = jobs.filter(function (j) { return shown.indexOf(j) === -1; });
  var more = others.length ? h('button', { class: 'pill', type: 'button', 'aria-haspopup': 'menu' }, '其他 ' + others.length + ' 个', icon('down')) : null;
  if (more) more.addEventListener('click', function () {
    openMenu(more, others.map(function (j) { return { label: h('span', { style: 'display:inline-flex;align-items:center;gap:8px' }, h('span', { class: 'dot ' + j.result }), j.name), hint: LABEL[j.result], run: function () { go(j.id); } }; }), 'left');
  });
  return h('div', { class: 'top' },
    h('button', { class: 'btn ghost', type: 'button', onclick: function () { go(''); }, title: '回到概览（Esc）' }, icon('back'), '运行概览'),
    h('span', { class: 'sep' }),
    state.run.pr ? h('span', { class: 'pr', text: '#' + state.run.pr }) : null,
    h('span', { class: 'sha', text: state.run.sha.slice(0, 8) }),
    h('div', { class: 'pills' }, shown.map(function (j) {
      return h('button', { class: 'pill' + (j === job ? ' on' + (j.result === 'failure' ? '' : ' neutral') : ''), type: 'button', onclick: function () { go(j.id); } }, h('span', { class: 'dot ' + j.result }), j.name);
    }), more),
    h('span', { class: 'grow' }),
    h('span', { class: 'note', text: 'j / k 切换' }),
    themeButton(),
    rerunButton(job));
}
function lvToolbar(state, job) {
  var exit = LV.parsed && LV.parsed.steps.filter(function (s) { return s.parent === undefined && s.exit; })[0];
  var meta = h('span', { class: 'meta' },
    [job.attempt > 1 ? '第 ' + job.attempt + ' 次尝试' : null, job.pool ? job.pool + (job.runner ? ' / ' + job.runner : '') : null, jobDur(job, Date.now())].filter(Boolean).join(' · '),
    job.runUrl ? [' · ', h('a', { href: job.runUrl, target: '_blank', rel: 'noopener', text: 'Actions run ↗' })] : null);
  var errs = LV.parsed ? LV.parsed.errors.length : 0;
  var moreBtn = h('button', { class: 'btn ghost', type: 'button', 'aria-label': '更多', 'aria-haspopup': 'menu' }, icon('more'));
  moreBtn.addEventListener('click', function () { lvMore(moreBtn, job); });
  return h('div', { class: 'tb' },
    h('span', { class: 'dot ' + job.result }), h('b', { text: job.name }),
    job.result === 'failure' ? h('span', { class: 'chip bad', text: exit ? 'exit ' + exit.exit : '失败' }) : h('span', { class: 'chip' + (job.result === 'success' ? ' ok' : job.result === 'running' || job.result === 'queued' ? ' warn' : ''), text: LABEL[job.result] }),
    meta, h('span', { class: 'grow' }),
    h('button', { class: 'btn', type: 'button', onclick: lvFindOpen }, icon('search'), h('span', { class: 'lbl', text: '查找' }), h('span', { class: 'kbd', text: '⌘F' })),
    errs ? h('button', { class: 'btn danger', type: 'button', onclick: function () { lvErr(1); } }, icon('err'), h('span', { class: 'lbl', text: '错误 ' + (LV.err + 1 || 0) + '/' + errs }), h('span', { class: 'kbd', text: 'E' })) : null,
    h('button', { class: 'btn' + (LV.wrap ? ' on' : ''), type: 'button', 'aria-pressed': String(LV.wrap), onclick: lvWrap }, h('span', { text: '换行' })),
    h('button', { class: 'btn', type: 'button', disabled: !LV.doc || !LV.doc.lines.length, onclick: function () { copy(agentText(job, state.run, LV.doc.lines, LV.parsed || parseLog(''), 0), '已复制给 Agent 的失败摘要'); } }, icon('bot'), h('span', { class: 'lbl', text: '复制给 Agent' })),
    h('a', { class: 'btn', href: job.logUrl, target: '_blank', rel: 'noopener' }, icon('ext'), h('span', { class: 'lbl', text: '原文' })),
    moreBtn);
}
function lvMore(anchor, job) {
  var items = [
    { icon: 'link', label: '复制运行链接', hint: '签名 7 天', run: function () { copy(runUrl(), '已复制运行链接'); } },
    { icon: 'copy', label: '复制全部文本', run: function () { copy(plain(LV.doc.text()), '已复制全部日志'); } },
    { icon: 'download', label: '下载 .log', run: function () {
      var a = h('a', { href: URL.createObjectURL(new Blob([plain(LV.doc.text())], { type: 'text/plain' })), download: job.id + '-' + BOOT.sha.slice(0, 8) + '.log' }); a.click(); } },
    job.archiveUrl ? { icon: 'download', label: '下载 .log.gz', href: job.archiveUrl } : null,
    job.runUrl ? { icon: 'pr', label: '打开 Actions run', href: job.runUrl } : null,
  ];
  var past = (job.attempts || []).filter(function (a) { return a.archiveUrl && a.key !== job.key; });
  if (past.length) {
    items.push('hr', { cap: '更早的尝试' });
    past.forEach(function (a) {
      var n = job.attempts.indexOf(a) + 1 + Math.max(0, job.attempt - job.attempts.length);
      items.push({ icon: 'history', label: '第 ' + n + ' 次尝试', hint: a.result ? (LABEL[a.result] || a.result) : '', run: function () { lvLoadAttempt(a, n); } });
    });
  }
  openMenu(anchor, items.filter(Boolean));
}
function lvBuild(state, job) {
  var app = document.getElementById('app');
  var scroller = h('div', { class: 'scroller' + (LV.wrap ? ' wrap' : '') });
  var box = h('div', { class: 'log' });
  scroller.append(box);
  LV.doc = new LogDoc(box);
  LV.el = {
    top: lvTop(state, job), tb: lvToolbar(state, job), find: null, banner: null,
    step: h('div', { class: 'steprow', hidden: true }), scroller: scroller, ruler: h('div', { class: 'ruler' }), errnav: null,
    latest: h('button', { class: 'latest', type: 'button', hidden: true, onclick: function () { LV.follow = true; scroller.scrollTop = scroller.scrollHeight; LV.el.latest.hidden = true; } }, icon('arrowdown'), '最新'),
    status: h('div', { class: 'status' }, h('span', { class: 'pos' }), h('span', { class: 'grow' }), h('span', { text: 'Esc 回到概览 · j/k 任务 · e 错误 · [ ] 步骤 · l 复制行链接 · w 换行' })),
  };
  LV.el.wrapBox = h('div', { class: 'logwrap' }, scroller, LV.el.ruler, LV.el.latest);
  app.replaceChildren(LV.el.top, LV.el.tb, LV.el.step, LV.el.wrapBox, LV.el.status);
  scroller.addEventListener('scroll', lvOnScroll, { passive: true });
  box.addEventListener('click', lvGutter);
  applyTheme();
}
function lvRefreshChrome() {
  var state = store.state, job = lvJob();
  if (!state || !job) return;
  var top = lvTop(state, job), tb = lvToolbar(state, job);
  LV.el.top.replaceWith(top); LV.el.tb.replaceWith(tb);
  LV.el.top = top; LV.el.tb = tb;
  applyTheme();
}
async function lvAppendAll(text) {
  var lines = text.split('\n'), step = 4000;
  for (var i = 0; i < lines.length; i += step) {
    LV.doc.append(lines.slice(i, i + step).join('\n') + (i + step < lines.length ? '\n' : ''));
    await new Promise(requestAnimationFrame);
  }
}
function lvBanner(content) {
  if (LV.el.banner) { LV.el.banner.remove(); LV.el.banner = null; }
  if (!content) return;
  LV.el.banner = h('div', { class: 'banner' }, content);
  LV.el.tb.after(LV.el.banner);
}
async function lvLoad(job, line) {
  lvClose();
  LV.key = job.key; LV.parsed = null; LV.err = -1; LV.sel = -1; LV.attempt = null; LV.follow = !line; LV.streamed = false; LV.offset = 0; LV.retry = 0;
  LV.doc.reset();
  lvBanner(null);
  if (job.result === 'queued' || job.result === 'pending') { lvWaiting(job); if (job.watchUrl) lvStream(job, true); return; }
  try {
    var res = await fetch(job.logUrl);
    var text = await res.text();
    if (!res.ok) throw new Error(res.status + ' ' + text);
    if (LV.job !== job.id || LV.key !== job.key) return;
    // A running log comes from the room's ring, which keeps only the last 512 KB.
    if (unfinished(job)) LV.offset = Number(res.headers.get('x-ring-start') || 0);
    if (LV.offset) lvBanner(['日志开头的 ' + Math.round(LV.offset / 1024) + ' KB 已不在实时缓冲里，下面的行号从缓冲开头算起；任务结束后会载入完整日志。']);
    await lvAppendAll(text);
    if (unfinished(job) && job.watchUrl) { lvStream(job, false); lvParse(); return; }
    lvParse();
    if (line) lvGoto(line - 1, true); else if (LV.parsed.errors.length) lvErr(1); else LV.el.scroller.scrollTop = LV.el.scroller.scrollHeight;
  } catch (e) {
    LV.doc.box.replaceChildren(h('div', { class: 'empty', text: '读取日志失败：' + (e.message || e) }));
  }
}
function lvStream(job, waiting) {
  var ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + job.watchUrl + '&from=' + (LV.offset + (waiting ? 0 : LV.doc.text().length)));
  LV.ws = ws; LV.live = true; LV.streamed = true;
  ws.onopen = function () { LV.retry = 0; };
  ws.onmessage = function (e) {
    if (waiting) { waiting = false; LV.doc.box.replaceChildren(); }
    LV.doc.append(e.data);
    if (LV.follow) LV.el.scroller.scrollTop = LV.el.scroller.scrollHeight;
    clearTimeout(LV.parseTimer); LV.parseTimer = setTimeout(lvParse, 800);
  };
  // A close is either the run finishing or the network: reload the archive, or reconnect with backoff.
  ws.onclose = function () {
    LV.ws = null; LV.live = false;
    refresh().then(function () {
      var j = lvJob();
      if (!j || current.name !== 'log' || LV.job !== j.id || LV.attempt) return;
      if (!unfinished(j) || j.key !== LV.key) return lvLoad(j, 0);
      if (waiting) return;
      LV.retryTimer = setTimeout(function () { if (!LV.ws && LV.key === j.key) lvStream(j, false); }, Math.min(30000, 1000 * Math.pow(2, LV.retry++)));
    });
  };
}
function lvWaiting(job) {
  var now = Date.now(), state = store.state;
  var full = (state.pools || []).map(function (p) { return p.id + ' ' + p.busy + '/' + (p.max == null ? '∞' : p.max); }).join(' · ');
  var cap = job.phase === 'capacity', claim = job.phase === 'claim';
  var stepRow = function (cls, dotCls, label, t, sub) { return h('div', { class: 'st ' + cls }, h('span', { class: 'm' }, h('span', { class: 'dot ' + dotCls })), h('span', { text: label }), h('span', { class: 't', text: t }), sub ? h('span', { class: 'sub', text: sub }) : null); };
  LV.doc.box.replaceChildren(h('div', { class: 'wait' }, h('div', { class: 'tlc' },
    h('h4', { text: job.result === 'pending' ? '还没有派发' : '还没有输出：在等 runner' }),
    stepRow('done', job.createdAt ? 'success' : 'queued', 'check 已创建', clock(job.createdAt)),
    stepRow(cap ? 'now' : claim ? 'done' : '', cap ? 'running' : claim ? 'success' : 'queued', cap ? '等待池容量 · 已等 ' + dur(now - job.createdAt) : '等待池容量', '最多 15m', cap ? full + '；每 60 秒探测一次' : null),
    stepRow(claim ? 'now' : '', claim ? 'running' : 'queued', claim ? '已派发到 ' + job.pool + '，等 runner 认领 · ' + dur(now - job.dispatchedAt) : '派发到池，等 runner 认领', '5m 宽限', claim && job.graceEndsAt ? '还剩 ' + dur(job.graceEndsAt - now) + '；宽限期内没有 runner 认领，就换到另一个健康的池' : '宽限期内没有 runner 认领，就换到另一个健康的池'),
    stepRow('', 'queued', '开始输出日志', '—'),
    h('div', { class: 'note', style: 'margin-top:10px', text: '第一行输出到达时，页面会自动切换到日志' }))));
}
async function lvLoadAttempt(a, n) {
  lvClose();
  LV.doc.reset(); LV.parsed = null; LV.err = -1;
  try {
    var res = await fetch(a.archiveUrl);
    if (!res.ok) throw new Error(String(res.status));
    var text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
    await lvAppendAll(text);
    LV.attempt = a.key;
    lvParse();
    var back = h('button', { class: 'btn ghost', type: 'button', onclick: function () { lvLoad(lvJob(), 0); } }, '回到最新一次');
    lvBanner([icon('history'), '正在看第 ' + n + ' 次尝试（' + (LABEL[a.result] || a.result || '未知') + '）', back]);
  } catch (e) { toast('读取这次尝试的日志失败：' + (e.message || e), { bad: true }); lvLoad(lvJob(), 0); }
}
views.log = {
  enter: function (p) {
    var state = store.state;
    if (!state) { document.getElementById('app').replaceChildren(h('div', { class: 'empty', text: '正在读取…' })); return; }
    var job = jobById(p.job);
    if (!job) { document.getElementById('app').replaceChildren(h('div', { class: 'empty', text: '这个运行里没有任务 ' + p.job })); return; }
    if (LV.job === job.id && LV.doc && document.contains(LV.doc.box)) { if (p.line) lvGoto(p.line - 1, true); return; }
    LV.job = job.id;
    LV.parsed = null; LV.err = -1;
    lvBuild(state, job);
    lvLoad(job, p.line);
    document.title = job.name + ' · ' + state.run.sha.slice(0, 8);
  },
  leave: function () { lvClose(); LV.job = null; },
  key: function (e, typing) { lvKey(e, typing); },
};
subscribe(function () {
  if (current.name !== 'log') return;
  if (!LV.job) return views.log.enter(current.params);
  var job = lvJob(); if (!job) return;
  lvRefreshChrome();
  if (LV.attempt) return;
  // A rerun or a pool failover gives the job a new attempt key; a finished live view needs its archive.
  if (job.key !== LV.key || (!unfinished(job) && LV.streamed)) return lvLoad(job, 0);
  if ((job.result === 'queued' || job.result === 'pending') && !LV.ws) lvWaiting(job);
});
`;
