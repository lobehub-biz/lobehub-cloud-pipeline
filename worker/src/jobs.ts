import type { Env } from './env';
import { DEFAULT_JOBS, JOBS_KEY, type JobSpec } from './env';

/** The configured jobs, falling back to the built-in list when KV is empty or unreadable. */
export async function jobSpecs(env: Env): Promise<JobSpec[]> {
  const raw = await env.KV.get<JobSpec[]>(JOBS_KEY, 'json').catch(() => null);
  return raw?.length ? raw : (DEFAULT_JOBS as JobSpec[]);
}
