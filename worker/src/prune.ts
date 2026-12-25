import type { Env } from './env';
import { writeRollups } from './rollup';

/** Retention by prefix, in days. The same numbers the README table states. */
const RULES: [string, number][] = [
  ['builds/', 7],
  ['logs/', 30],
  ['attempts/', 30],
  ['rollups/', 30],
];

const DAY_IN_KEY = /\/(\d{4}-\d{2}-\d{2})(?:\/|\.json$)/;

/**
 * When an object stopped being new: the end of the day in its key for dated records (an attempt
 * record is rewritten when the report adds its metadata, which resets `uploaded`), else its upload.
 */
function settledAt(key: string, uploaded: Date) {
  const day = DAY_IN_KEY.exec(key)?.[1];
  return day ? Date.parse(day) + 86_400_000 : uploaded.getTime();
}

/**
 * Deletes what the retention rules say is expired. Lifecycle rules would do it declaratively, but
 * they drift silently when a number changes here; this reads the numbers instead.
 */
export async function prune(env: Env): Promise<Response> {
  const now = Date.now();
  // Before deleting: a finished day is summed while all of its attempts are still there. The report
  // is secondary; a failure here must not hold back retention.
  let rolledUp: string[] = [];
  let rollupError: string | undefined;
  try {
    rolledUp = await writeRollups(env, now);
  } catch (error) {
    rollupError = error instanceof Error ? error.message : String(error);
    console.log(`rollup failed: ${rollupError}`);
  }
  let deleted = 0;
  let kept = 0;

  for (const [prefix, days] of RULES) {
    const cutoff = now - days * 86_400_000;
    let cursor: string | undefined;

    do {
      const page = await env.LOGS.list({ cursor, limit: 500, prefix });
      for (const object of page.objects) {
        if (settledAt(object.key, object.uploaded) > cutoff) {
          kept++;
          continue;
        }
        await env.LOGS.delete(object.key);
        deleted++;
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  return Response.json({ deleted, kept, rolledUp, ...(rollupError ? { rollupError } : {}) });
}
