import type { Env, JobSpec } from './env';
import { createCheckRetrying, installToken } from './github';
import { shouldSkip } from './scope';
import { pkey, projectOf } from './project';

/** Skipped required checks still get an explicit terminal result, without a runner or installation. */
export async function planJobs(env: Env, specs: JobSpec[], sha: string, files: string[] | null, installationId?: number): Promise<JobSpec[]> {
  const selected: JobSpec[] = [];
  const tokens = new Map<string, string>();
  for (const spec of specs) {
    const reason = shouldSkip(spec, files);
    if (!reason) { selected.push(spec); continue; }
    const token = tokens.get(spec.repo) ?? await installToken(env, spec.repo, { checks: 'write' }, installationId);
    tokens.set(spec.repo, token);
    await createCheckRetrying(env, token, spec.repo, sha, spec.name ?? `relay / ${spec.id}`, {
      externalId: `scope:${sha}:${spec.id}`, status: 'completed', conclusion: 'skipped',
      title: `${spec.id} skipped`, summary: reason,
    });
    await env.KV.put(pkey(projectOf(spec.repo), 'result', sha, spec.id), 'skipped', { expirationTtl: 7 * 86_400 });
  }
  return selected;
}
