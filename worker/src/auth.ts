import { logSignature, timingSafeEqual } from './crypto';
import type { Env } from './env';
import { runMessage, soleProject, type Project } from './project';

/**
 * Who may read a run, a log or an archive: whoever holds a signature for it, or whoever Cloudflare
 * Access let through to this host. The signature path is for scripts and agents; a browser behind
 * Access never sees a link expire.
 */
const B64URL = /[-_]/g;

function b64urlBytes(value: string): Uint8Array {
  const padded = value.replace(B64URL, (c) => (c === '-' ? '+' : '/'));
  return Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
}
/** Access public keys, cached: they rotate rarely and a fetch per request would be wasteful. */
async function accessKeys(env: Env): Promise<JsonWebKey[]> {
  const cached = await env.KV.get('access:keys');
  if (cached) return JSON.parse(cached) as JsonWebKey[];

  const response = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  if (!response.ok) return [];

  const { keys } = (await response.json()) as { keys: JsonWebKey[] };
  await env.KV.put('access:keys', JSON.stringify(keys), { expirationTtl: 3600 });
  return keys;
}

/**
 * True when the request carries an Access JWT this app issued. Only ever a second way in: the
 * signature path stays, so a script without a browser session still works.
 */
export async function verifyAccess(request: Request, env: Env): Promise<boolean> {
  const jwt = request.headers.get('cf-access-jwt-assertion');
  if (!jwt || !env.ACCESS_AUD) return false;

  const [head, body, signature] = jwt.split('.');
  if (!head || !body || !signature) return false;

  try {
    const claims = JSON.parse(new TextDecoder().decode(b64urlBytes(body))) as { aud?: string[] | string; exp?: number };
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud ?? ''];
    if (!audience.includes(env.ACCESS_AUD)) return false;
    if (claims.exp && Date.now() / 1000 > claims.exp) return false;

    const header = JSON.parse(new TextDecoder().decode(b64urlBytes(head))) as { kid?: string };
    const jwk = (await accessKeys(env)).find((key) => (key as { kid?: string }).kid === header.kid);
    if (!jwk) return false;

    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlBytes(signature),
      new TextEncoder().encode(`${head}.${body}`),
    );
  } catch {
    return false;
  }
}


/** A signature over `message.exp` that has not expired; `exp=0` is a link that never expires. */
export async function signatureValid(message: string, url: URL, env: Env): Promise<boolean> {
  const exp = Number(url.searchParams.get('exp') ?? 0);
  if (exp && Date.now() / 1000 > exp) return false;
  return timingSafeEqual(await logSignature(message, exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
}

export async function readAllowed(request: Request, url: URL, env: Env, message: string): Promise<boolean> {
  return (await signatureValid(message, url, env)) || (await verifyAccess(request, env));
}

/**
 * A link to a run of one project. A link signed before projects were named (`run/<sha>`) still opens
 * for the one project that existed then: same secret, same commit, nothing widened.
 */
export async function runAllowed(request: Request, url: URL, env: Env, project: Project, sha: string): Promise<boolean> {
  if (await signatureValid(runMessage(project, sha), url, env)) return true;
  if (project.id === soleProject(env).id && await signatureValid(`run/${sha}`, url, env)) return true;
  return verifyAccess(request, env);
}

/** What a browser gets for a dead link: where to find a live one, not a bare status line. */
export function expiredPage(): Response {
  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>链接已过期</title>
<style>:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:light-dark(#f7f7f8,#111113);color:light-dark(#18181b,#ececee);font:400 13px/20px -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB",sans-serif}
main{max-width:460px;padding:24px}h1{font-size:18px;line-height:26px;font-weight:600;margin:0 0 8px}p{margin:0 0 6px;color:light-dark(#52525b,#a1a1aa)}</style></head>
<body><main><h1>这个链接已经过期</h1><p>日志链接带有时效签名。请回到 PR，重新点开对应 check 的 Details。</p><p>登录过 Cloudflare Access 的浏览器不受时效限制：登录后刷新本页即可。</p></main></body></html>`;
  return new Response(html, { status: 410, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
