import type { Env } from './env';

/** Retention by prefix, in days. The same numbers the README table states. */
const RULES: [string, number][] = [
  ['builds/', 7],
  ['logs/', 30],
  ['attempts/', 30],
];

/**
 * Deletes what the retention rules say is expired. Lifecycle rules would do it declaratively, but
 * they drift silently when a number changes here; this reads the numbers instead.
 */
export async function prune(env: Env): Promise<Response> {
  const now = Date.now();
  let deleted = 0;
  let kept = 0;

  for (const [prefix, days] of RULES) {
    const cutoff = now - days * 86_400_000;
    let cursor: string | undefined;

    do {
      const page = await env.LOGS.list({ cursor, limit: 500, prefix });
      for (const object of page.objects) {
        if (object.uploaded.getTime() > cutoff) {
          kept++;
          continue;
        }
        await env.LOGS.delete(object.key);
        deleted++;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  return Response.json({ deleted, kept });
}
