import { parseLog } from './parse';
import { CORE_JS } from './client/core';
import { LOGDOC_JS } from './client/logdoc';
import { LOGTOOLS_JS } from './client/logtools';
import { LOGVIEW_JS } from './client/logview';
import { OVERVIEW_JS } from './client/overview';
import { BASE_CSS } from './styles';
import { VIEWS_CSS } from './views.css';

/**
 * The run page: a static shell plus one script and one stylesheet. The script carries the same
 * `parseLog` the tests exercise; wrangler's keep-names wraps inner functions in `__name`, so the
 * bundle brings a no-op of it.
 */
const APP_JS = ['"use strict";', 'var __name = function (f) { return f; };', parseLog.toString(), CORE_JS, LOGDOC_JS, OVERVIEW_JS, LOGVIEW_JS, LOGTOOLS_JS, 'route(); refresh();'].join('\n');
const APP_CSS = BASE_CSS + VIEWS_CSS;

function digest(text: string) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}
const VERSION = digest(APP_JS + APP_CSS);

/** Theme before first paint: the stored choice, else the system's. */
const THEME = `(function(){var c='system';try{c=localStorage.getItem('ci-viewer-appearance')||'system'}catch(e){}var d=c==='dark'||(c==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.appearance=d?'dark':'light'})()`;

const escapeJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export function runPage(sha: string, search: string, repo: string): Response {
  const query = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const name of ['exp', 'sig']) if (query.get(name)) kept.set(name, query.get(name)!);
  const boot = { sha, repo, query: kept.size ? `?${kept}` : '' };
  const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${sha.slice(0, 8).replace(/[^0-9a-f]/gi, '')} · run</title>
<script>${THEME}</script>
<link rel="stylesheet" href="/_/app.css?v=${VERSION}">
<script id="boot" type="application/json">${escapeJson(boot)}</script>
<script defer src="/_/app.js?v=${VERSION}"></script>
</head>
<body><div class="app" id="app"></div></body>
</html>`;
  return new Response(html, { headers: { 'cache-control': 'private, no-cache', 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
}

export function asset(pathname: string): Response | null {
  const headers = { 'cache-control': 'public, max-age=31536000, immutable' };
  if (pathname === '/_/app.js') return new Response(APP_JS, { headers: { ...headers, 'content-type': 'text/javascript; charset=utf-8' } });
  if (pathname === '/_/app.css') return new Response(APP_CSS, { headers: { ...headers, 'content-type': 'text/css; charset=utf-8' } });
  return null;
}
