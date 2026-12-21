import { logSignature } from './crypto';
import { DEFAULT_JOBS, JOBS_KEY, type Env, type JobSpec } from './env';

/**
 * One run, one stage at a time: the list on the left is the run's jobs, the stage on the right
 * is the selected one. Everything inside the stage is the existing stage page, so follow, search
 * and download behave the same as when that page is opened directly.
 */
const TTL = 3600;

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

type Panel = { id: string; name: string; key: string; url: string; result: string };

async function specs(env: Env): Promise<JobSpec[]> {
  const raw = await env.KV.get<JobSpec[]>(JOBS_KEY, 'json').catch(() => null);
  return raw?.length ? raw : (DEFAULT_JOBS as JobSpec[]);
}

/**
 * The current attempt per job. The dispatch already knows the key and keeps it in KV for the run;
 * the newest archive is the fallback for a run older than that record.
 */
async function panels(sha: string, env: Env): Promise<Panel[]> {
  const exp = Math.floor(Date.now() / 1000) + TTL;
  const out: Panel[] = [];

  for (const spec of await specs(env)) {
    const known = await env.KV.get(`runkey:${sha}:${spec.id}`);
    const found = known ? null : await env.LOGS.list({ limit: 20, prefix: `logs/${spec.id}/${sha}-` });
    const key = known ?? found?.objects.at(-1)?.key ?? '';
    const sig = key ? await logSignature(key, exp, env.RELAY_SECRET) : '';

    out.push({
      id: spec.id,
      key,
      name: spec.name ?? spec.id,
      url: key ? `/v/${key}?exp=${exp}&sig=${sig}` : '',
      result: (await env.KV.get(`result:${sha}:${spec.id}`)) ?? (key ? 'running' : 'unknown'),
    });
  }

  // A failure is what the reader came for: it leads the list, the running stages follow.
  const rank = (panel: Panel) => (panel.result === 'failure' ? 0 : panel.result === 'running' ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}

export async function runView(sha: string, search: string, env: Env): Promise<Response> {
  const list = await panels(sha, env);
  const chosen = list.find((panel) => panel.url)?.id ?? '';
  const failed = list.filter((panel) => panel.result === 'failure').length;

  const rows = list
    .map(
      (panel) => `<button class="row" type="button" data-id="${escape(panel.id)}"
      data-url="${escape(panel.url)}" data-result="${escape(panel.result)}"${panel.url ? '' : ' disabled'}
      ${panel.id === chosen ? 'aria-current="true"' : ''}>
  <span class="dot"></span>
  <span class="name">${escape(panel.name)}</span>
  <span class="result">${escape(panel.result)}</span>
</button>`,
    )
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(sha.slice(0, 8))} · run</title>
<style>
  :root { color-scheme: dark; --bg: #0b0b0f; --bar: #12121a; --line: #23232e; --ink: #d8d8e2;
          --dim: #858593; --faint: #5c5c6b; --ok: #46b16a; --bad: #e05252; --warn: #c98a2b }
  html, body { height: 100%; margin: 0; background: var(--bg); color: var(--ink);
               font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace }
  header { position: fixed; inset: 0 0 auto; z-index: 3; display: flex; align-items: center; gap: 10px;
           height: 42px; padding: 0 12px; background: var(--bar); border-bottom: 1px solid var(--line) }
  .sha { color: var(--faint) } .count { color: var(--dim) } .grow { flex: 1 }
  .act { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border: 1px solid var(--line);
         border-radius: 5px; background: #16161f; color: var(--dim); font: inherit; font-size: 11px; cursor: pointer }
  .act:hover { color: var(--ink); background: #22222b } .act[disabled] { opacity: .45; cursor: default }
  .act.hi { color: #f0c6c6; border-color: #4a2526; background: #1d1214 }

  main { position: fixed; inset: 42px 0 0; display: flex; min-height: 0 }
  nav { flex: none; width: 240px; overflow: auto; border-right: 1px solid var(--line); background: #0d0d13 }
  .row { display: flex; align-items: center; gap: 7px; width: 100%; height: 30px; padding: 0 10px;
         border: 0; border-bottom: 1px solid #1b1b25; background: none; color: var(--dim);
         font: inherit; font-size: 11px; text-align: left; cursor: pointer }
  .row:hover:not([disabled]) { background: #14141c; color: var(--ink) }
  .row[aria-current='true'] { background: #17171f; color: var(--ink); box-shadow: 2px 0 0 #3b3b4d inset }
  .row[disabled] { opacity: .45; cursor: default }
  .row .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  .row .result { margin-left: auto; color: var(--faint); font-size: 10px }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--faint); flex: none }
  .row[data-result='failure'] .dot { background: var(--bad) }
  .row[data-result='failure'] .result { color: #d98b8b }
  .row[data-result='success'] .dot { background: var(--ok) }
  .row[data-result='running'] .dot { background: var(--warn) }

  section { flex: 1; min-width: 0; display: flex; flex-direction: column }
  iframe { flex: 1; width: 100%; border: 0; background: var(--bg) }
  .empty { flex: 1; display: grid; place-items: center; color: var(--faint) }
</style>
</head>
<body>
<header>
  <span class="sha">${escape(sha.slice(0, 8))}</span>
  <span class="count">${list.length} 个步骤${failed ? ` · ${failed} 失败` : ''}</span>
  <span class="grow"></span>
  <button class="act hi" type="button" id="jump"${failed ? '' : ' disabled'}>第一个失败</button>
  <button class="act" type="button" id="retry-failed"${failed ? '' : ' disabled'}>重跑失败</button>
  <button class="act" type="button" id="retry-all">重跑全部</button>
</header>
<main>
  <nav>${rows}</nav>
  <section id="stage">
    ${chosen ? '' : '<div class="empty">这次运行还没有任何步骤写出内容</div>'}
    <iframe id="frame"${chosen ? ` src="${escape(list.find((p) => p.id === chosen)!.url)}"` : ' hidden'} title="stage"></iframe>
  </section>
</main>
<script type="module">
  const frame = document.getElementById('frame');
  const stage = document.getElementById('stage');
  const rows = [...document.querySelectorAll('.row')];

  function show(row) {
    for (const other of rows) other.toggleAttribute('aria-current', other === row);
    if (!row?.dataset.url) return;
    stage.querySelector('.empty')?.remove();
    frame.hidden = false;
    frame.src = row.dataset.url;
    history.replaceState(null, '', '#' + row.dataset.id);
  }

  for (const row of rows) row.addEventListener('click', () => show(row));
  document.getElementById('jump').onclick = () =>
    show(rows.find((row) => row.dataset.result === 'failure'));

  // Rerun mirrors GitHub: the same commit, either only what failed or everything.
  async function post(mode) {
    const buttons = ['jump', 'retry-failed', 'retry-all'].map((id) => document.getElementById(id));
    for (const button of buttons) button.disabled = true;
    try {
      const response = await fetch(location.pathname.replace('/r/', '/rerun/') + location.search + '&mode=' + mode, {
        method: 'POST',
      });
      if (!response.ok) alert('rerun failed: ' + response.status);
      else setTimeout(() => location.reload(), 800);
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  }
  document.getElementById('retry-failed').onclick = () => post('failed');
  document.getElementById('retry-all').onclick = () => post('all');

  const initial = document.getElementById(location.hash.slice(1));
  if (initial && initial !== rows.find((row) => row.getAttribute('aria-current') === 'true')) show(initial);
</script>
</body>
</html>`;

  return new Response(html, {
    headers: { 'cache-control': 'private, max-age=30', 'content-type': 'text/html; charset=utf-8' },
  });
}
