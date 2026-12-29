import type { Env } from './env';
import { pkey, runPath, soleProject } from './project';
import { projectJobs } from './projects';
import { installToken } from './github';

/** Close only the latest relay-owned check with a terminal result recorded for its current key. */
export async function reconcile(env: Env, sha: string, apply = false, override?: { key: string; result: string }) {
  const project = soleProject(env);
  const token = await installToken(env, project.repo, { checks: 'write' });
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-cloud-relay', 'content-type': 'application/json' };
  const response = await fetch(`https://api.github.com/repos/${project.repo}/commits/${sha}/check-runs?per_page=100`, { headers });
  if (!response.ok) throw new Error(`reconciliation lookup failed (${response.status})`);
  const { check_runs: checks } = await response.json() as { check_runs: { id: number; name: string; status: string; external_id?: string; app: { slug: string }; details_url?: string }[] };
  const changes: { job: string; checkId: number; result: string; key: string; applied: boolean }[] = [];
  for (const spec of await projectJobs(env, project.repo)) {
    const key = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
    if (!key) continue;
    const result = override?.key === key ? override.result : await env.KV.get(pkey(project, 'result', sha, spec.id));
    if (!['success', 'failure', 'cancelled'].includes(result ?? '')) continue;
    // A new-format attempt has its exact check id; its own lifecycle owns recovery.
    if (await env.KV.get(`attempt:${key}`)) continue;
    const name = spec.name ?? `relay / ${spec.id}`;
    const check = checks.filter((check) => check.name === name && !check.external_id && check.app.slug === 'lobehub-cloud-build-relay'
      && (check.details_url?.includes(runPath(project, sha)) || check.details_url?.includes(`/r/${sha}`))).sort((a, b) => b.id - a.id)[0];
    if (!check || check.status === 'completed') continue;
    if (apply) {
      const pool = await env.KV.get(pkey(project, 'poolof', sha, spec.id));
      const updated = await fetch(`https://api.github.com/repos/${spec.repo}/check-runs/${check.id}`, {
        method: 'PATCH', headers, body: JSON.stringify({ status: 'completed', conclusion: result,
          output: { title: `${spec.id} ${result}`, summary: `Recovered the result already reported by the executor.\n\npool: ${pool ?? 'unknown'}\n\nLog: ${check.details_url}` } }),
      });
      if (!updated.ok) throw new Error(`reconciliation update failed (${updated.status})`);
    }
    changes.push({ job: spec.id, checkId: check.id, result: result!, key, applied: apply });
  }
  return changes;
}
