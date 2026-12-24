/** Log view tools: error navigation, steps, search, line links and keys. Plain JS shipped as text. */
export const LOGTOOLS_JS = String.raw`
// ---- log view tools: errors, steps, search, gutter links, keys ----
function lvParse() {
  if (!LV.doc) return;
  var job = lvJob();
  LV.parsed = parseLog(LV.doc.text(), { failed: job && job.result === 'failure' });
  LV.doc.mark(LV.parsed);
  var total = Math.max(1, LV.doc.lines.length);
  LV.el.ruler.replaceChildren.apply(LV.el.ruler, LV.parsed.errors.map(function (e, i) {
    return h('i', { style: 'top:' + (e.line / total * 100) + '%', title: 'L' + (e.line + 1), onclick: function () { LV.err = i; lvShowErr(); } });
  }));
  if (LV.el.errnav) { LV.el.errnav.remove(); LV.el.errnav = null; }
  if (LV.parsed.errors.length) {
    LV.el.errnav = h('div', { class: 'errnav' }, icon('err'), h('span', { class: 'cnt' }), h('span', { class: 'kbd', text: 'E' }),
      h('button', { class: 'icon', type: 'button', 'aria-label': '上一个错误', onclick: function () { lvErr(-1); } }, icon('up')),
      h('button', { class: 'icon', type: 'button', 'aria-label': '下一个错误', onclick: function () { lvErr(1); } }, icon('down')));
    LV.el.wrapBox.append(LV.el.errnav);
  }
  lvErrCount();
  lvRefreshChrome();
  lvOnScroll();
}
function lvErrCount() {
  if (!LV.el.errnav || !LV.parsed) return;
  LV.el.errnav.querySelector('.cnt').textContent = '错误 ' + (LV.err + 1 || 0) + ' / ' + LV.parsed.errors.length;
}
function lvErr(dir) {
  if (!LV.parsed || !LV.parsed.errors.length) return;
  var n = LV.parsed.errors.length;
  LV.err = LV.err === -1 ? (dir > 0 ? 0 : n - 1) : (LV.err + dir + n) % n;
  lvShowErr();
}
function lvShowErr() {
  LV.doc.els.forEach(function (el) { el.classList.remove('cur'); });
  var line = LV.parsed.errors[LV.err].line;
  if (LV.doc.els[line]) LV.doc.els[line].classList.add('cur');
  lvGoto(line, false);
  lvErrCount();
  lvRefreshChrome();
}
function lvGoto(i, select) {
  var el = LV.doc.els[Math.max(0, Math.min(i, LV.doc.els.length - 1))];
  if (!el) return;
  LV.follow = false;
  el.scrollIntoView({ block: 'center' });
  if (select) lvSelect(Number(el.dataset.i));
}
function lvSelect(i) {
  if (LV.sel >= 0 && LV.doc.els[LV.sel]) LV.doc.els[LV.sel].classList.remove('sel');
  LV.sel = i;
  if (LV.doc.els[i]) LV.doc.els[i].classList.add('sel');
  history.replaceState(null, '', '#job=' + encodeURIComponent(LV.job) + '&L=' + (i + 1));
}
function lvGutter(e) {
  var ln = e.target.closest && e.target.closest('.ln');
  if (!ln || ln.dataset.i == null) return;
  if (e.clientX - ln.getBoundingClientRect().left > 60) return;
  var i = Number(ln.dataset.i);
  lvSelect(i);
  copy(lineUrl(LV.job, i + 1), '已复制 L' + (i + 1) + ' 的链接');
}
// Lines inside an off-screen chunk have no layout (content-visibility), so search chunks first.
function lvFirstVisible() {
  var chunks = LV.doc.box.children, top = LV.el.scroller.scrollTop, lo = 0, hi = chunks.length - 1;
  if (!LV.doc.els.length) return 0;
  while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (chunks[mid].offsetTop <= top) lo = mid; else hi = mid - 1; }
  // A contained chunk is its rows' offsetParent, so their offsets are relative to it.
  var chunk = chunks[lo], rows = chunk.children, a = 0, b = rows.length - 1;
  var rowTop = function (r) { return r.offsetParent === chunk ? chunk.offsetTop + r.offsetTop : r.offsetTop; };
  while (a < b) { var m = (a + b) >> 1; if (rowTop(rows[m]) + rows[m].offsetHeight <= top) a = m + 1; else b = m; }
  var row = rows[a];
  return row && row.dataset.i != null ? Number(row.dataset.i) : 0;
}
var lvScrollFrame = 0;
function lvOnScroll() {
  if (lvScrollFrame) return;
  lvScrollFrame = requestAnimationFrame(function () {
    lvScrollFrame = 0;
    var s = LV.el.scroller; if (!s || !LV.doc) return;
    var atBottom = s.scrollHeight - s.scrollTop - s.clientHeight < 40;
    if (atBottom) LV.follow = true; else if (LV.live) LV.follow = false;
    LV.el.latest.hidden = !LV.live || atBottom;
    var first = LV.doc.els.length ? lvFirstVisible() : 0;
    var last = Math.min(LV.doc.lines.length, first + Math.ceil(s.clientHeight / 19));
    LV.el.status.querySelector('.pos').textContent = LV.doc.lines.length ? 'L' + (first + 1) + '–L' + last + ' / ' + LV.doc.lines.length : '';
    var steps = LV.parsed ? LV.parsed.steps.filter(function (st) { return st.parent === undefined && st.start <= first; }) : [];
    var cur = steps[steps.length - 1];
    if (!cur) { LV.el.step.hidden = true; return; }
    LV.el.step.hidden = false;
    var bad = cur.exit !== null && cur.exit !== 0;
    LV.el.step.replaceChildren(h('span', { class: bad ? 'exit-bad' : 'exit-ok', text: cur.exit === null ? '●' : bad ? '✗' : '✓' }), h('b', { text: cur.name }),
      cur.startedAt ? h('span', { text: clock(Date.parse(cur.startedAt)) + ' 开始' }) : null,
      h('span', { class: 'r' }, cur.exit !== null ? h('span', { class: bad ? 'exit-bad' : 'exit-ok', text: 'exit ' + cur.exit }) : h('span', { text: '进行中' })));
  });
}
function lvStep(dir) {
  if (!LV.parsed) return;
  var first = lvFirstVisible();
  var starts = LV.parsed.steps.map(function (s) { return s.start; }).sort(function (a, b) { return a - b; });
  var target = dir > 0 ? starts.find(function (s) { return s > first + 1; }) : starts.filter(function (s) { return s < first; }).pop();
  if (target != null) { LV.follow = false; LV.doc.els[target].scrollIntoView({ block: 'start' }); }
}
function lvWrap() {
  LV.wrap = !LV.wrap;
  LV.el.scroller.classList.toggle('wrap', LV.wrap);
  lvRefreshChrome();
}
// search
var FIND = { q: '', caseSensitive: false, regex: false, hits: [], idx: -1, marked: [] };
function lvFindOpen() {
  if (!LV.el.find) {
    var input = h('input', { type: 'text', placeholder: '在日志中查找', spellcheck: 'false', autocomplete: 'off', 'aria-label': '查找', value: FIND.q });
    var hits = h('span', { class: 'hits' });
    var opt = function (label, key, title) {
      var b = h('button', { class: 'btn' + (FIND[key] ? ' on' : ''), type: 'button', title: title, 'aria-pressed': String(FIND[key]) }, label);
      b.addEventListener('click', function () { FIND[key] = !FIND[key]; b.classList.toggle('on', FIND[key]); b.setAttribute('aria-pressed', String(FIND[key])); lvFind(0); });
      return b;
    };
    input.addEventListener('input', function () { FIND.q = input.value; lvFind(0); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); lvFind(e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { e.preventDefault(); lvFindClose(); }
    });
    LV.el.find = h('div', { class: 'find' }, icon('search'), input, opt('Aa', 'caseSensitive', '区分大小写'), opt('.*', 'regex', '正则'), hits,
      h('button', { class: 'icon', type: 'button', 'aria-label': '上一个', onclick: function () { lvFind(-1); } }, icon('up')),
      h('button', { class: 'icon', type: 'button', 'aria-label': '下一个', onclick: function () { lvFind(1); } }, icon('down')),
      h('button', { class: 'icon', type: 'button', 'aria-label': '关闭查找', onclick: lvFindClose }, icon('x')));
    LV.el.tb.after(LV.el.find);
  }
  var field = LV.el.find.querySelector('input');
  field.focus(); field.select();
}
function lvFindClose() {
  FIND.marked.forEach(function (i) { LV.doc.highlight(i, null); });
  FIND.marked = []; FIND.hits = []; FIND.idx = -1;
  if (LV.el.find) { LV.el.find.remove(); LV.el.find = null; }
}
function lvFind(step) {
  var hitsEl = LV.el.find && LV.el.find.querySelector('.hits');
  FIND.marked.forEach(function (i) { LV.doc.highlight(i, null); });
  FIND.marked = [];
  var re = null;
  if (FIND.q) {
    try { re = new RegExp(FIND.regex ? FIND.q : FIND.q.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), FIND.caseSensitive ? 'g' : 'gi'); }
    catch (e) { if (hitsEl) hitsEl.textContent = '正则无效'; return; }
  }
  if (step === 0) {
    FIND.hits = [];
    if (re) LV.doc.lines.forEach(function (l, i) { re.lastIndex = 0; if (re.test(plain(l))) FIND.hits.push(i); });
    var first = lvFirstVisible();
    FIND.idx = FIND.hits.length ? Math.max(0, FIND.hits.findIndex(function (i) { return i >= first; })) : -1;
  } else if (FIND.hits.length) {
    FIND.idx = (FIND.idx + step + FIND.hits.length) % FIND.hits.length;
  }
  var near = FIND.hits.slice(Math.max(0, FIND.idx - 200), FIND.idx + 200);
  near.forEach(function (i) { LV.doc.highlight(i, re); FIND.marked.push(i); });
  if (FIND.idx >= 0) {
    var line = FIND.hits[FIND.idx];
    var m = LV.doc.els[line].querySelector('mark'); if (m) m.classList.add('now');
    lvGoto(line, false);
  }
  if (hitsEl) hitsEl.textContent = FIND.q ? (FIND.hits.length ? (FIND.idx + 1) + ' / ' + FIND.hits.length : '没有匹配') : '';
}
function lvKey(e, typing) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); lvFindOpen(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  var jobs = store.state ? sortJobs(store.state.jobs) : [];
  var at = jobs.findIndex(function (j) { return j.id === LV.job; });
  var k = e.key;
  if (k === 'Escape') { e.preventDefault(); if (LV.el.find) lvFindClose(); else go(''); }
  else if (k === 'j' || k === 'k') { var next = jobs[(at + (k === 'j' ? 1 : -1) + jobs.length) % jobs.length]; if (next) { e.preventDefault(); go(next.id); } }
  else if (k === 'e' || k === 'E') { e.preventDefault(); lvErr(e.shiftKey ? -1 : 1); }
  else if (k === ']' || k === '[') { e.preventDefault(); lvStep(k === ']' ? 1 : -1); }
  else if (k === 'w') { e.preventDefault(); lvWrap(); }
  else if (k === 'l') { e.preventDefault(); var i = LV.sel >= 0 ? LV.sel : lvFirstVisible(); lvSelect(i); copy(lineUrl(LV.job, i + 1), '已复制 L' + (i + 1) + ' 的链接'); }
}
`;
