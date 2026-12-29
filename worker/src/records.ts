import type { Env } from './env';
import { pkey, soleProject } from './project';

/**
 * Display-only records for the run page. Each is a convenience index: losing one write to a race
 * hides an old attempt from the list, it never changes what runs or what a check says.
 */
const TTL = 7 * 86_400;
const MAX_ATTEMPTS = 20;

export type PrMeta = { title?: string; headRef?: string; author?: string };

export async function recordAttempt(env: Env, sha: string, job: string, key: string) {
  const keys = await attemptKeys(env, sha, job);
  if (keys.includes(key)) return;
  await env.KV.put(pkey(soleProject(env), 'attempts', sha, job), JSON.stringify([...keys, key].slice(-MAX_ATTEMPTS)), { expirationTtl: TTL });
}

export async function attemptKeys(env: Env, sha: string, job: string): Promise<string[]> {
  const raw = await env.KV.get(pkey(soleProject(env), 'attempts', sha, job));
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export async function rememberPr(env: Env, pr: number, meta: PrMeta) {
  const { title, headRef, author } = meta;
  await env.KV.put(pkey(soleProject(env), 'prmeta', pr), JSON.stringify({ title, headRef, author }), { expirationTtl: TTL });
}

export async function prMeta(env: Env, pr: number): Promise<PrMeta | null> {
  const raw = await env.KV.get(pkey(soleProject(env), 'prmeta', pr));
  return raw ? (JSON.parse(raw) as PrMeta) : null;
}
