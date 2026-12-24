/** ANSI colours, the chunked log document and the agent hand-off text. Plain JS shipped as text. */
export const LOGDOC_JS = String.raw`
// ---- ANSI rendering and the chunked log document ----
function ansiNodes(text) {
  var out = [];
  var re = /\u001b\[([0-9;?]*)([A-Za-z])/g;
  var st = { f: -1, g: -1, b: false, d: false, u: false };
  var last = 0, m;
  function push(s) {
    if (!s) return;
    var cls = [];
    if (st.f >= 0) cls.push('f' + st.f); if (st.g >= 0) cls.push('g' + st.g, st.f < 0 ? 'gi' : '');
    if (st.b) cls.push('b'); if (st.d) cls.push('d'); if (st.u) cls.push('u');
    cls = cls.filter(Boolean);
    out.push(cls.length ? h('span', { class: cls.join(' '), text: s }) : document.createTextNode(s));
  }
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    last = re.lastIndex;
    if (m[2] !== 'm') continue;
    var codes = m[1] === '' ? [0] : m[1].split(';').map(Number);
    for (var i = 0; i < codes.length; i++) {
      var c = codes[i];
      if (c === 0) st = { f: -1, g: -1, b: false, d: false, u: false };
      else if (c === 1) st.b = true; else if (c === 2) st.d = true; else if (c === 22) { st.b = false; st.d = false; }
      else if (c === 4) st.u = true; else if (c === 24) st.u = false;
      else if (c >= 30 && c <= 37) st.f = c - 30; else if (c >= 90 && c <= 97) st.f = c - 82; else if (c === 39) st.f = -1;
      else if (c >= 40 && c <= 47) st.g = c - 40; else if (c >= 100 && c <= 107) st.g = c - 92; else if (c === 49) st.g = -1;
      else if ((c === 38 || c === 48) && codes[i + 1] === 5) { var n = codes[i + 2]; if (n < 16) { if (c === 38) st.f = n; else st.g = n; } i += 2; }
      else if ((c === 38 || c === 48) && codes[i + 1] === 2) i += 4;
    }
  }
  push(text.slice(last));
  return out;
}
function cleanLine(raw) {
  var line = raw.slice(-1) === '\r' ? raw.slice(0, -1) : raw;
  var at = line.lastIndexOf('\r');
  return at === -1 ? line : line.slice(at + 1);
}
function lineEl(n, text, cls) {
  var tx = h('span', { class: 'tx' });
  tx.append.apply(tx, ansiNodes(text));
  if (!text) tx.textContent = ' ';
  return h('div', { class: 'ln' + (cls ? ' ' + cls : ''), 'data-n': String(n) }, tx);
}
function linesView(lines, from, to, errs, offset) {
  var box = h('div', { class: 'log' });
  for (var i = from; i <= to; i++) box.append(lineEl(i + 1 + offset, lines[i], errs.has(i) ? 'err' : /^===== /.test(plain(lines[i])) ? 'step' : ''));
  return box;
}

var CHUNK = 256;
function LogDoc(container) {
  this.box = container; this.lines = []; this.els = []; this.carry = ''; this.chunk = null; this.tailEl = null; this.errs = new Set();
}
LogDoc.prototype.reset = function () { this.box.replaceChildren(); this.lines = []; this.els = []; this.carry = ''; this.chunk = null; this.tailEl = null; this.errs = new Set(); };
LogDoc.prototype.append = function (text) {
  var parts = (this.carry + text).split('\n');
  this.carry = parts.pop();
  var frag = document.createDocumentFragment();
  for (var i = 0; i < parts.length; i++) {
    var line = cleanLine(parts[i]);
    var n = this.lines.length;
    this.lines.push(line);
    if (!this.chunk || n % CHUNK === 0) {
      this.chunk = h('div', { class: 'chunk' });
      this.chunk.style.containIntrinsicSize = 'auto ' + (CHUNK * 19) + 'px';
      frag.append(this.chunk);
    }
    var el = lineEl(n + 1, line, /^===== /.test(plain(line)) ? 'step' : '');
    el.dataset.i = String(n);
    this.chunk.append(el);
    this.els.push(el);
  }
  if (this.tailEl) this.tailEl.remove();
  this.box.append(frag);
  this.tailEl = null;
  if (this.carry) { this.tailEl = lineEl(this.lines.length + 1, cleanLine(this.carry), ''); this.box.append(this.tailEl); }
};
LogDoc.prototype.text = function () { return this.lines.join('\n') + (this.carry ? '\n' + this.carry : ''); };
LogDoc.prototype.mark = function (parsed) {
  var self = this;
  this.errs.forEach(function (i) { if (self.els[i]) self.els[i].classList.remove('err', 'cur'); });
  this.errs = new Set(parsed.errors.map(function (e) { return e.line; }));
  this.errs.forEach(function (i) { if (self.els[i]) self.els[i].classList.add('err'); });
};
LogDoc.prototype.highlight = function (i, re) {
  var el = this.els[i]; if (!el) return;
  var tx = el.querySelector('.tx');
  if (!re) { tx.replaceChildren.apply(tx, ansiNodes(this.lines[i])); if (!this.lines[i]) tx.textContent = ' '; return; }
  var s = plain(this.lines[i]), at = 0, m; re.lastIndex = 0;
  var nodes = [];
  while ((m = re.exec(s)) && m[0]) { nodes.push(s.slice(at, m.index), h('mark', { text: m[0] })); at = m.index + m[0].length; }
  nodes.push(s.slice(at));
  tx.replaceChildren.apply(tx, nodes);
};

function reasonText(reason, job) {
  if (!reason) return job.result === 'failure' ? '失败，日志里没有找到可识别的错误' : '';
  if (reason.kind === 'vitest') return reason.failed + ' 个测试失败' + (reason.first ? '：' + reason.first : '');
  if (reason.kind === 'tsc') return reason.failed + ' 个类型错误，第一个在 ' + reason.first;
  if (reason.kind === 'gate') return reason.names.join('、') + ' 失败';
  return reason.step + ' 以 exit ' + reason.exit + ' 结束';
}

/** Text an agent can act on without reaching the log host: /log sits behind Access. */
function agentText(job, run, lines, parsed, offset) {
  var off = offset || 0;
  var out = [];
  out.push('CI failure: ' + (REPO || 'repo') + (run.pr ? ' PR #' + run.pr : '') + (run.title ? ' "' + run.title + '"' : '') + ' @ ' + run.sha.slice(0, 8));
  out.push('Job: ' + job.name + ' — ' + job.result + (job.attempt > 1 ? ', attempt ' + job.attempt : '') + (job.pool ? ', pool ' + job.pool : '') + (job.runner ? ' / ' + job.runner : ''));
  var r = parsed.reason;
  if (r) out.push('Reason: ' + (r.kind === 'vitest' ? r.failed + ' failing test(s), first: ' + r.first : r.kind === 'tsc' ? r.failed + ' type error(s), first at ' + r.first : r.kind === 'gate' ? 'gate failed: ' + r.names.join(', ') : r.step + ' exited ' + r.exit));
  if (parsed.excerpt) {
    out.push('', '--- excerpt (lines ' + (parsed.excerpt.start + 1 + off) + '-' + (parsed.excerpt.end + 1 + off) + ') ---');
    out.push(lines.slice(parsed.excerpt.start, parsed.excerpt.end + 1).map(plain).join('\n'));
  }
  var failedStep = parsed.steps.find(function (s) { return s.parent === undefined && s.exit; });
  var from = failedStep ? failedStep.start : 0, to = failedStep && failedStep.end != null ? failedStep.end : lines.length - 1;
  out.push('', '--- last 200 lines' + (failedStep ? ' of step ' + failedStep.name : '') + ' ---');
  out.push(lines.slice(Math.max(from, to - 199), to + 1).map(plain).join('\n'));
  out.push('', 'Full log (needs a Cloudflare Access session or a bypass for /log/*): curl -s \'' + location.origin + job.logUrl + '\'');
  return out.join('\n');
}
`;
