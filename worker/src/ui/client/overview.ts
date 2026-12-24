/** The overview: failure cards, running tails, the queue and finished chips. Plain JS shipped as text. */
export const OVERVIEW_JS = String.raw`
// ---- overview: failures first, then what is still running ----
var excerpts = {};   // job key -> { lines, parsed, offset } | 'loading' | 'error'
var tails = {};      // job key -> { ws, lines, el }
var pendingRender = false;
document.addEventListener('selectionchange', function () { if (pendingRender && getSelection().isCollapsed && current.name === 'overview') views.overview.render(); });
function loadExcerpt(job) {
  if (excerpts[job.key]) return;
  excerpts[job.key] = 'loading';
  fetch(job.logUrl + '&tail=400').then(async function (res) {
    if (!res.ok) throw new Error(String(res.status));
    var offset = Number(res.headers.get('x-line-offset') || 0);
    var text = await res.text();
    var parsed = parseLog(text, { failed: true });
    excerpts[job.key] = { lines: parsed.lines, parsed: parsed, offset: offset };
  }).catch(function () { excerpts[job.key] = 'error'; }).then(function () { if (current.name === 'overview') views.overview.render(); });
}
function openTail(job) {
  if (tails[job.key] || !job.watchUrl) return;
  var t = { lines: [], el: h('div', { class: 'tail log' }), carry: '' };
  tails[job.key] = t;
  var ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + job.watchUrl + '&from=-4096');
  t.ws = ws;
  ws.onmessage = function (e) {
    var parts = (t.carry + e.data).split('\n');
    t.carry = parts.pop();
    t.lines = t.lines.concat(parts.map(cleanLine)).filter(function (l) { return plain(l).trim(); }).slice(-3);
    t.el.replaceChildren.apply(t.el, t.lines.map(function (l) { return lineEl('', l, ''); }));
  };
  ws.onclose = function () { delete tails[job.key]; refresh(); };
}
function closeTails(keep) {
  Object.keys(tails).forEach(function (k) { if (!keep || !keep.has(k)) { tails[k].ws.onclose = null; tails[k].ws.close(); delete tails[k]; } });
}
function header(state) {
  var run = state.run, jobs = state.jobs;
  var failed = jobs.filter(function (j) { return j.result === 'failure'; }).length;
  var busy = jobs.filter(unfinished);
  var passed = jobs.filter(function (j) { return j.result === 'success'; }).length;
  return h('div', { class: 'top' },
    h('span', { class: 'repo', text: REPO.split('/').pop() || 'run' }),
    run.pr ? h('span', { class: 'pr', text: '#' + run.pr }) : null,
    run.title ? h('span', { class: 'title', text: run.title, title: run.title }) : null,
    h('span', { class: 'sha', text: run.sha.slice(0, 8) }),
    run.headRef ? h('span', { class: 'chip branch', text: '⎇ ' + run.headRef }) : null,
    h('span', { class: 'grow' }),
    failed ? h('span', { class: 'chip bad', text: failed + ' 失败' }) : null,
    busy.length ? h('span', { class: 'chip warn', text: busy.filter(function (j) { return j.result === 'running'; }).length + ' 运行 · ' + busy.filter(function (j) { return j.result !== 'running'; }).length + ' 排队' }) : null,
    passed ? h('span', { class: 'chip ok', text: passed + ' 通过' }) : null,
    elapsed(state),
    h('span', { class: 'sep' }),
    themeButton(),
    prButton(run),
    rerunButton(null));
}
function failureCard(job, run) {
  if (job.key) loadExcerpt(job);
  var ex = excerpts[job.key];
  var meta = [job.attempt > 1 ? '第 ' + job.attempt + ' 次尝试' : null, job.pool ? job.pool + (job.runner ? ' / ' + job.runner : '') : null, jobDur(job, Date.now())].filter(Boolean).join(' · ');
  var firstLine = ex && ex.parsed && ex.parsed.excerpt ? ex.parsed.errors.length ? ex.parsed.errors[0].line + 1 + ex.offset : ex.parsed.excerpt.start + 1 + ex.offset : 0;
  var body = !ex || ex === 'loading' ? h('div', { class: 'note', style: 'padding:10px 14px', text: '正在读取日志…' })
    : ex === 'error' ? h('div', { class: 'note', style: 'padding:10px 14px', text: '读取日志失败，打开日志查看完整内容。' })
    : ex.parsed.excerpt ? h('div', { class: 'ex' }, linesView(ex.lines, ex.parsed.excerpt.start, ex.parsed.excerpt.end, new Set(ex.parsed.errors.map(function (e) { return e.line; })), ex.offset)) : null;
  return h('div', { class: 'fc' },
    h('div', { class: 'fh' }, h('span', { class: 'dot failure' }), h('b', { text: job.name }), h('span', { class: 'meta', text: meta }), h('span', { class: 'grow' }),
      job.runUrl ? h('a', { class: 'btn ghost', href: job.runUrl, target: '_blank', rel: 'noopener', title: '打开 Actions run' }, icon('ext')) : null),
    h('div', { class: 'why', text: job.note && (!job.started || !(ex && ex.parsed && ex.parsed.excerpt)) ? job.note : ex && ex.parsed ? reasonText(ex.parsed.reason, job) : '失败' }),
    body,
    h('div', { class: 'acts' },
      h('button', { class: 'btn', type: 'button', onclick: function () { go(job.id, firstLine); } }, icon('term'), '打开日志' + (firstLine ? ' L' + firstLine : '')),
      h('button', { class: 'btn', type: 'button', disabled: !(ex && ex.parsed), onclick: function () { copy(agentText(job, run, ex.lines, ex.parsed, ex.offset), '已复制给 Agent 的失败摘要'); } }, icon('bot'), '复制给 Agent'),
      h('button', { class: 'btn', type: 'button', onclick: function () { copy(lineUrl(job.id, firstLine), '已复制行链接'); } }, icon('link'), '复制行链接'),
      h('span', { class: 'grow' }),
      h('button', { class: 'btn', type: 'button', onclick: function () { rerun('job', job.id); } }, icon('rerun'), '重跑此任务')));
}
function runningCard(job) {
  openTail(job);
  var t = tails[job.key];
  return h('div', { class: 'rc' },
    h('div', { class: 'rh' }, h('span', { class: 'dot running' }), h('b', { text: job.name }),
      h('span', { class: 'meta', text: [job.pool ? job.pool + (job.runner ? ' / ' + job.runner : '') : null, jobDur(job, Date.now())].filter(Boolean).join(' · ') }),
      h('span', { class: 'grow' }), h('button', { class: 'btn ghost', type: 'button', onclick: function () { go(job.id); } }, icon('term'), '打开')),
    t ? t.el : null);
}
function waitingText(job, state, now) {
  if (job.result === 'pending') return '还没有派发';
  if (job.phase === 'capacity') {
    var full = (state.pools || []).filter(function (p) { return p.max != null && p.busy >= p.max; }).map(function (p) { return p.id + ' ' + p.busy + '/' + p.max; });
    return '等待池容量 · 已等 ' + dur(now - job.createdAt) + (full.length ? ' · ' + full.join('、') + ' 已满' : '');
  }
  return '已派发到 ' + job.pool + '，等 runner 认领 · ' + dur(now - (job.dispatchedAt || job.createdAt));
}
views.overview = {
  enter: function () { this.render(); },
  leave: function () { closeTails(); },
  render: function () {
    var app = document.getElementById('app');
    // Polling must not wipe a selection someone is about to copy; render once it is released.
    var sel = getSelection();
    if (sel && !sel.isCollapsed && app.contains(sel.anchorNode)) { pendingRender = true; return; }
    pendingRender = false;
    var state = store.state;
    if (!state) { app.replaceChildren(h('div', { class: 'empty', text: store.error ? '读取运行状态失败：' + store.error : '正在读取…' })); return; }
    var run = state.run, jobs = sortJobs(state.jobs), now = Date.now();
    var failed = jobs.filter(function (j) { return j.result === 'failure'; });
    var running = jobs.filter(function (j) { return j.result === 'running'; });
    var waiting = jobs.filter(function (j) { return j.result === 'queued' || j.result === 'pending'; });
    var done = jobs.filter(function (j) { return !unfinished(j) && j.result !== 'failure'; });
    closeTails(new Set(running.map(function (j) { return j.key; })));
    var rest = jobs.length - failed.length;
    var summary = failed.length
      ? h('div', { class: 'sum' }, h('h1', { class: 'bad', text: failed.length + ' 个任务失败' }), h('span', { class: 'meta', text: '其余 ' + rest + ' 个：' + [running.length + ' 运行', waiting.length + ' 排队', done.length + ' 已结束'].join('、') }))
      : running.length || waiting.length
        ? h('div', { class: 'sum' }, h('h1', { text: '运行中' }), h('span', { class: 'meta', text: done.length + ' / ' + jobs.length + ' 已结束' }))
        : jobs.length ? h('div', { class: 'sum' }, h('h1', { class: 'ok', text: '全部通过' }), h('span', { class: 'meta', text: jobs.length + ' 个任务' })) : null;
    var chipsFor = function (list) {
      return h('div', { class: 'chips' }, list.map(function (j) {
        return h('button', { class: 'chip' + (j.result === 'success' ? ' ok' : ''), type: 'button', onclick: function () { go(j.id); } }, j.result === 'success' ? '✓ ' : j.result === 'skipped' ? '⤼ ' : '■ ', j.name + ' ' + jobDur(j, now));
      }));
    };
    var col = h('div', { class: 'col' },
      summary,
      jobs.length ? null : h('div', { class: 'empty', text: '这个 commit 还没有任何任务记录' }),
      failed.map(function (j) { return failureCard(j, run); }),
      running.length ? [h('div', { class: 'sec', text: '运行中 ' + running.length }), running.map(runningCard)] : null,
      waiting.length ? [h('div', { class: 'sec', text: '排队 ' + waiting.length }), waiting.map(function (j) {
        return h('div', { class: 'rc' }, h('div', { class: 'rh' }, h('span', { class: 'dot ' + j.result }), h('b', { text: j.name }), h('span', { class: 'meta', text: waitingText(j, state, now) }), h('span', { class: 'grow' }),
          j.key ? h('button', { class: 'btn ghost', type: 'button', onclick: function () { go(j.id); } }, '详情') : null));
      })] : null,
      done.length ? [h('div', { class: 'sec', text: '已结束 ' + done.length }), chipsFor(done)] : null);
    var scroll = app.querySelector('.body');
    var top = scroll ? scroll.scrollTop : 0;
    app.replaceChildren(header(state), h('div', { class: 'body' }, col));
    app.querySelector('.body').scrollTop = top;
    applyTheme();
    document.title = (failed.length ? '✗ ' : running.length || waiting.length ? '… ' : '✓ ') + (run.pr ? '#' + run.pr + ' ' : '') + run.sha.slice(0, 8);
  },
  key: function (e, typing) {
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    var jobs = store.state ? sortJobs(store.state.jobs) : [];
    if (e.key === 'Enter' || e.key === 'j') { var f = jobs[0]; if (f) { e.preventDefault(); go(f.id); } }
  },
};
subscribe(function () { if (current.name === 'overview') views.overview.render(); });
`;
