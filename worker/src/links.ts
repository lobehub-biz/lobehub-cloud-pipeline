import { logSignature } from './crypto';
import { parseLogKey, runMessage, runPath } from './project';

/** How long a link the relay hands out stays valid; an Access session does not need it at all. */
export const LINK_TTL = 7 * 86_400;

/**
 * The run page for an old per-log link: `logs/<project>/<job>/<sha>-<ts>-<uuid>` becomes
 * `/r/<project>/<sha>?exp&sig#job=<job>`, so every bookmark and check link lands in the new page.
 * A key written before projects were named (`logs/<job>/<sha>-…`) keeps its old path and signature.
 */
export async function runLink(key: string, secret: string, now = Date.now()): Promise<string | null> {
  const parsed = parseLogKey(key);
  if (!parsed) return null;
  const exp = Math.floor(now / 1000) + LINK_TTL;
  const message = parsed.project ? runMessage(parsed.project, parsed.sha) : `run/${parsed.sha}`;
  const path = parsed.project ? runPath(parsed.project, parsed.sha) : `/r/${parsed.sha}`;
  return `${path}?exp=${exp}&sig=${await logSignature(message, exp, secret)}#job=${encodeURIComponent(parsed.job)}`;
}
