/**
 * The HTML shell for the run page and the pool report. Everything else is the built app under
 * `/_/` (worker/ui, served by Workers Static Assets); `version` cache-busts it on each deploy.
 */
type Shell = { page: 'run'; project: string; sha: string; search: string; repo: string } | { page: 'pools'; search: string; repo: string };

/** Pins `color-scheme` before first paint to the stored choice; the app does the same afterwards. */
const APPEARANCE = `(function(){try{var c=localStorage.getItem('ci-viewer-appearance');if(c==='light'||c==='dark')document.documentElement.style.colorScheme=c}catch(e){}})()`;

const escapeJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export function shellPage(shell: Shell, version: string): Response {
  const sha = shell.page === 'run' ? shell.sha : '';
  // Only the run page is reachable by a signed link; its signature rides along on every request it makes.
  const query = new URLSearchParams(shell.search);
  const kept = new URLSearchParams();
  if (shell.page === 'run') for (const name of ['exp', 'sig']) if (query.get(name)) kept.set(name, query.get(name)!);
  const boot = { page: shell.page, project: shell.page === 'run' ? shell.project : '', sha, repo: shell.repo, query: kept.size ? `?${kept}` : '' };
  const title = shell.page === 'run' ? `${sha.slice(0, 8).replace(/[^0-9a-f]/gi, '')} · run` : '池子报告 · relay';
  const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<script>${APPEARANCE}</script>
<link rel="stylesheet" href="/_/app.css?v=${version}">
<script id="boot" type="application/json">${escapeJson(boot)}</script>
<script type="module" src="/_/app.js?v=${version}"></script>
</head>
<body><div id="app"></div></body>
</html>`;
  return new Response(html, { headers: { 'cache-control': 'private, no-cache', 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
}
