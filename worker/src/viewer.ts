/** Escapes a string for use inside an HTML text node; the run page is world-readable. */
const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/**
 * Static shell. The log is never in the HTML: the page pulls the archive first (so a finished
 * run still reads), then subscribes from that byte offset for whatever arrives next.
 *
 * The terminal is xterm on WebGL: a plain <pre> re-lays out the whole text on every chunk, which
 * a build log outgrows quickly. The page pins itself to the bottom while the reader is already
 * there, and stops pinning the moment they scroll up.
 */
export function viewer(key: string, search: string): Response {
  const path = `/logs/${key.replace(/^logs\//, '')}`;
  const stage = key.split('/')[1] ?? 'log';
  const back = new URLSearchParams(search).get('back');
  const stamp = key.split('/').pop() ?? '';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(stage)} · ${escape(key)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.min.css">
<style>
  :root {
    color-scheme: dark;
    --bg: #0e0e12; --bar: #17171d; --line: #272730;
    --ink: #dcdce3; --dim: #7a7a86; --accent: #9aa4ff;
    --ok: #4ec98a; --warn: #e3c07a; --bad: #f2717c;
    --top: 46px;
  }
  html, body { height: 100%; margin: 0; background: var(--bg); color: var(--ink);
                font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace }
  body[data-search='1'] { --top: 94px }

  header { position: fixed; inset: 0 0 auto; z-index: 2; height: 45px;
           display: flex; align-items: center; gap: 10px; padding: 0 12px 0 14px;
           background: var(--bar); border-bottom: 1px solid var(--line) }
  .stage { font-size: 13px; font-weight: 600; letter-spacing: .01em }
  .sha { color: var(--dim); font-size: 12px; font-variant-numeric: tabular-nums }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dim); flex: none }
  body[data-state='live'] .dot { background: var(--ok); box-shadow: 0 0 0 3px #4ec98a22 }
  body[data-state='error'] .dot { background: var(--bad) }
  #state { color: var(--dim); font-size: 12px }
  body[data-state='live'] #state { color: var(--ok) }

  .tools { margin-left: auto; display: flex; align-items: center; gap: 4px }
  .tool { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
          border: 0; border-radius: 6px; background: transparent; color: var(--dim); cursor: pointer }
  .tool:hover { background: #22222b; color: var(--ink) }
  .tool svg { width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 1.7 }
  .tool[aria-pressed='true'] { background: #262633; color: var(--accent) }
  a.tool { text-decoration: none }
  .back { font-size: 14px; line-height: 1 }

  #find { position: fixed; inset: 46px 0 auto; z-index: 2; display: none; align-items: center; gap: 8px;
          padding: 8px 14px; background: var(--bar); border-bottom: 1px solid var(--line) }
  body[data-search='1'] #find { display: flex }
  #find input { flex: 1; min-width: 0; padding: 5px 9px; border: 1px solid var(--line); border-radius: 6px;
                background: #101016; color: var(--ink); font: inherit; font-size: 12px; outline: none }
  #find input:focus { border-color: #3d3d4e }
  #find input::placeholder { color: #55555f }
  #hits { color: var(--dim); font-size: 12px; font-variant-numeric: tabular-nums; min-width: 52px; text-align: right }
  #find .tool:disabled { opacity: .4; cursor: default; background: transparent }

  #term { position: fixed; inset: var(--top) 0 0; padding: 8px 4px 46px 12px; transition: top .12s ease }
  #term .xterm { height: 100% }
  #term .xterm-viewport { height: 100% !important; background: var(--bg) !important }
  #term .xterm-viewport::-webkit-scrollbar { width: 10px }
  #term .xterm-viewport::-webkit-scrollbar-thumb { background: #2f2f3a; border-radius: 6px }

  #jump { position: fixed; right: 20px; bottom: 18px; z-index: 3; display: none; align-items: center; gap: 6px;
          padding: 6px 11px 6px 9px; border: 1px solid var(--line); border-radius: 999px; background: #23232d;
          color: var(--ink); font: inherit; font-size: 12px; cursor: pointer }
  #jump[data-show='1'] { display: inline-flex }
  #jump:hover { background: #2d2d38 }
  #jump svg { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 1.8 }

  #fail { position: fixed; inset: var(--top) 0 auto; z-index: 1; padding: 7px 14px; display: none;
          background: #3a1f22; color: #f0b3b8; font-size: 12px }
</style>
</head>
<body data-state="loading" data-search="0">
<header>
  ${back ? `<a class="tool back" href="${escape(back)}" title="Back to the run">←</a>` : ''}
  <span class="stage">${escape(stage)}</span>
  <span class="sha">${escape(stamp.slice(0, 8))}</span>
  <span class="dot"></span>
  <span id="state">loading…</span>
  <span class="tools">
    <button class="tool" id="find-open" type="button" aria-pressed="false" title="Search (⌘F)">
      <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.6-3.6"></path></svg>
    </button>
    <a class="tool" href="/a${path}${escape(search)}" download title="Download archive">
      <svg viewBox="0 0 24 24"><path d="M12 4v10"></path><path d="m7.5 10.5 4.5 4.5 4.5-4.5"></path><path d="M4.5 19h15"></path></svg>
    </a>
  </span>
</header>
<div id="find">
  <input id="find-input" type="text" placeholder="Find in log" spellcheck="false" autocomplete="off">
  <span id="hits"></span>
  <button class="tool" id="find-prev" type="button" title="Previous (⇧⏎)">
    <svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"></path></svg>
  </button>
  <button class="tool" id="find-next" type="button" title="Next (⏎)">
    <svg viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"></path></svg>
  </button>
  <button class="tool" id="find-close" type="button" title="Close (Esc)">
    <svg viewBox="0 0 24 24"><path d="m6 6 12 12"></path><path d="m18 6-12 12"></path></svg>
  </button>
</div>
<div id="term"></div>
<div id="fail"></div>
<button id="jump" type="button">
  <svg viewBox="0 0 24 24"><path d="M12 5v14"></path><path d="m6.5 13.5 5.5 5.5 5.5-5.5"></path></svg>
  latest
</button>
<script src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-webgl@0.18.0/lib/addon-webgl.js"></script>
<script src="https://cdn.jsdelivr.net/npm/@xterm/addon-search@0.16.0/lib/addon-search.js"></script>
<script>window.onerror = (message, source, line) => { const box = document.getElementById("fail"); if (box) { box.textContent = message + " @ line " + line; box.style.display = "block"; } };</script>
<script type="module">
  const body = document.body;
  const state = document.getElementById('state');
  const jump = document.getElementById('jump');
  const fail = document.getElementById('fail');
  const findBar = document.getElementById('find');
  const findOpen = document.getElementById('find-open');
  const findInput = document.getElementById('find-input');
  const hits = document.getElementById('hits');
  const findNext = document.getElementById('find-next');
  const findPrev = document.getElementById('find-prev');
  const key = ${JSON.stringify(path)};
  const query = ${JSON.stringify(search)};

  // Streams the decoded archive in slices; one giant write blocks the renderer for seconds.
  const SLICE = 65536;
  let follow = true;
  // Characters held, not bytes: the room from-offset is a JS string offset.
  let held = 0;

  const term = new Terminal({
    allowProposedApi: true,
    convertEol: true,
    cursorBlink: false,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: 12,
    lineHeight: 1.35,
    scrollback: 50000,
    theme: {
      background: '#0e0e12',
      foreground: '#dcdce3',
      cursor: '#0e0e12',
      selectionBackground: '#3a3a48',
      black: '#0e0e12', brightBlack: '#55555f',
      red: '#f2717c', brightRed: '#ff8b95',
      green: '#4ec98a', brightGreen: '#8fe0b4',
      yellow: '#e3c07a', brightYellow: '#f5d494',
      blue: '#8fa4ff', brightBlue: '#a9b8ff',
      magenta: '#d79bf0', brightMagenta: '#e6b8f7',
      cyan: '#78d5d8', brightCyan: '#96e6e9',
      white: '#dcdce3', brightWhite: '#f4f4f7',
    },
  });
  term.open(document.getElementById('term'));

  // UMD builds expose a namespace; the constructor sits on the same name.
  const Fit = FitAddon.FitAddon || FitAddon;
  const Webgl = WebglAddon.WebglAddon || WebglAddon;
  const Search = SearchAddon.SearchAddon || SearchAddon;

  let fit = null;
  try {
    fit = new Fit();
    term.loadAddon(fit);
    fit.fit();
  } catch {}

  // WebGL draws the whole viewport in one pass; without it a long log crawls. A lost context
  // falls back to the DOM renderer rather than to a dead screen.
  let gl = null;
  try {
    gl = new Webgl();
    gl.onContextLoss(() => { gl.dispose(); gl = null; });
    term.loadAddon(gl);
  } catch {
    gl = null;
  }

  const search = new Search();
  term.loadAddon(search);

  const pinned = () => term.buffer.active.viewportY >= term.buffer.active.baseY;
  const pin = () => {
    follow = true;
    jump.dataset.show = '0';
    term.scrollToBottom();
  };

  jump.onclick = pin;
  term.onScroll(() => {
    // Only a reader who moves away from the bottom unpins; content arriving does not.
    const atBottom = pinned();
    if (!atBottom && follow) { follow = false; jump.dataset.show = '1'; }
    if (atBottom && !follow) pin();
  });

  const refit = () => {
    try { fit && fit.fit(); } catch {}
    if (follow) term.scrollToBottom();
  };
  addEventListener('resize', refit);
  try { new ResizeObserver(refit).observe(document.getElementById('term')); } catch {}

  // --- find --------------------------------------------------------------------------------
  const DECORATIONS = {
    activeMatchBackground: '#b8791f',
    activeMatchColorOverviewRuler: '#f5d494',
    matchBackground: '#5c4517',
    matchOverviewRuler: '#e3c07a',
  };
  const opts = (incremental) => ({ decorations: DECORATIONS, incremental, caseSensitive: false, regex: false });

  const setHits = (index, count) => {
    hits.textContent = count ? (index + 1) + '/' + count : '';
    findNext.disabled = findPrev.disabled = !count;
  };

  search.onDidChangeResults((event) => setHits(event.resultIndex, event.resultCount));

  // Incremental only while typing: the addon does not recount results in that mode, so every
  // explicit step (Enter, the arrows) runs a full search and refreshes the count.
  const run = (backwards, incremental) => {
    const needle = findInput.value;
    if (!needle) { search.clearDecorations(); setHits(-1, 0); return; }
    if (backwards) search.findPrevious(needle, opts(false));
    else search.findNext(needle, opts(incremental === true));
  };

  const openFind = () => {
    body.dataset.search = '1';
    findOpen.setAttribute('aria-pressed', 'true');
    findInput.focus();
    findInput.select();
    if (findInput.value) run(false, false);
    refit();
  };
  const closeFind = () => {
    body.dataset.search = '0';
    findOpen.setAttribute('aria-pressed', 'false');
    search.clearDecorations();
    setHits(-1, 0);
    refit();
    term.focus();
  };

  findOpen.onclick = () => (body.dataset.search === '1' ? closeFind() : openFind());
  document.getElementById('find-close').onclick = closeFind;
  findNext.onclick = () => run(false, false);
  findPrev.onclick = () => run(true, false);
  findInput.oninput = () => run(false, false);

  findInput.onkeydown = (event) => {
    if (event.key === 'Enter') { event.preventDefault(); run(event.shiftKey, false); }
    if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
  };
  addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openFind();
    } else if (event.key === 'Escape' && body.dataset.search === '1') {
      closeFind();
    }
  });

  // --- content -----------------------------------------------------------------------------
  const write = (text) => {
    if (!text) return Promise.resolve();
    held += text.length;
    if (text.length <= SLICE) return new Promise((done) => term.write(text, done));
    let at = 0;
    return new Promise((done) => {
      const step = () => {
        if (at >= text.length) return done();
        const piece = text.slice(at, at + SLICE);
        at += piece.length;
        term.write(piece, step);
      };
      step();
    });
  };

  const showFail = (message) => {
    body.dataset.state = 'error';
    fail.textContent = message;
    fail.style.display = 'block';
  };

  try {
    const response = await fetch('/a' + key + query);
    if (response.ok && response.body) {
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        await write(decoder.decode(chunk.value, { stream: true }));
        if (follow) term.scrollToBottom();
      }
      await write(decoder.decode());
    } else if (!response.ok) {
      showFail('archive unavailable (' + response.status + ') — only what arrives live is shown');
    }
  } catch (error) {
    showFail('archive failed: ' + error);
  }

  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const from = held;
  const socket = new WebSocket(protocol + '//' + location.host + '/watch' + key + query + '&from=' + from);
  socket.onopen = () => { body.dataset.state = 'live'; state.textContent = 'live'; };
  socket.onclose = () => { body.dataset.state = 'closed'; state.textContent = 'closed'; };
  socket.onerror = () => { body.dataset.state = 'error'; state.textContent = 'stream error'; };
  socket.onmessage = async (event) => {
    await write(event.data);
    if (follow) term.scrollToBottom();
    if (findInput.value) run(false, true);
  };

  pin();
  window.term = term;
  window.search = search;
</script>
</body>
</html>`;

  return new Response(html, {
    headers: { 'cache-control': 'private, max-age=60', 'content-type': 'text/html; charset=utf-8' },
  });
}
