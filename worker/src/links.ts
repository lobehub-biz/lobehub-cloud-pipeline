import { logSignature } from './crypto';

/** How long a link the relay hands out stays valid; an Access session does not need it at all. */
export const LINK_TTL = 7 * 86_400;

/**
 * The run page for an old per-log link: `logs/<job>/<sha>-<ts>-<uuid>` becomes
 * `/r/<sha>?exp&sig#job=<job>`, so every bookmark and check link lands in the new page.
 */
export async function runLink(key: string, secret: string, now = Date.now()): Promise<string | null> {
  const [root, job, rest] = key.split('/');
  const sha = rest?.split('-')[0];
  if (root !== 'logs' || !job || !sha) return null;
  const exp = Math.floor(now / 1000) + LINK_TTL;
  return `/r/${sha}?exp=${exp}&sig=${await logSignature(`run/${sha}`, exp, secret)}#job=${encodeURIComponent(job)}`;
}
