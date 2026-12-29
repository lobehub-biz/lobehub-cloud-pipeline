import { hmac, timingSafeEqual } from './crypto';
import type { Env, JobSpec } from './env';
import { pools } from './env';
import { dispatch, installToken } from './github';
import { boardCall, cancelAttempt } from './scheduling';
import { pkey, projectOf, soleProject } from './project';
import { projectJobs } from './projects';
import { reconcile } from './reconcile';

export const cancelSignature = (target: string, source: string, pr: number, sha: string, ts: string, secret: string) =>
  hmac(`cancel.${target}.${source}.${pr}.${sha}.${ts}`, secret);

/** The repo-scoped workflow token cancels Actions; the App only dispatches the signed request. */
export async function cancelClosedPr(env: Env, repo: string, pr: number, sha: string, installationId?: number, closeVersion?: number) {
  const project = projectOf(repo);
  const state = await boardCall(env, 'pr-status', '', { pr: String(pr), project: project.id });
  if (!state.closed || (closeVersion !== undefined && state.version !== closeVersion)) return;
  closeVersion = state.version;
  const heads = new Set([sha, await env.KV.get(pkey(project, 'head', pr))].filter(Boolean) as string[]);
  for (const head of heads) {
    await env.KV.put(pkey(project, 'cancel', head, ''), '1', { expirationTtl: 7 * 86_400 });
    for (const spec of await projectJobs(env, repo)) await cancelJob(env, spec, head, installationId, pr, closeVersion!);
  }
  for (const target of new Set([repo, ...pools(env).map((pool) => pool.repo)])) {
    const state = await boardCall(env, 'pr-status', '', { pr: String(pr), project: project.id });
    if (!state.closed || state.version !== closeVersion) return;
    const ts = String(Date.now());
    await dispatch(env, target, await installToken(env, target, { contents: 'write' }, installationId), {
      sourceRepo: repo, pr, sha, ts, sig: await cancelSignature(target, repo, pr, sha, ts, env.RELAY_SECRET),
    }, 'cancel-pr');
  }
}
async function cancelJob(env: Env, spec: JobSpec, sha: string, installationId: number | undefined, pr: number, closeVersion: number) {
  const project = projectOf(spec.repo);
  const state = await boardCall(env, 'pr-status', '', { pr: String(pr), project: project.id });
  if (!state.closed || state.version !== closeVersion) return;
  await env.KV.put(pkey(project, 'cancel', sha, spec.id), '1', { expirationTtl: 7 * 86_400 });
  const key = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
  if (!key || await cancelAttempt(env, key, closeVersion)) return;
  const result = await env.KV.get(pkey(project, 'result', sha, spec.id));
  if (['success', 'failure', 'cancelled'].includes(result ?? '')) { await reconcile(env, sha, true); return; }
  const token = await installToken(env, spec.repo, { checks: 'write' }, installationId);
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-cloud-relay', 'content-type': 'application/json' };
  const response = await fetch(`https://api.github.com/repos/${spec.repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(spec.name ?? `relay / ${spec.id}`)}&filter=all&per_page=100`, { headers });
  if (!response.ok) throw new Error(`legacy check lookup failed (${response.status})`);
  const { check_runs } = await response.json() as { check_runs: { id: number; external_id?: string; status: string; app: { id: number } }[] };
  // Freeze old ids. A newer attempt has an external_id and must never be selected by a late close.
  for (const check of check_runs.filter((c) => c.app.id === Number(env.APP_ID) && !c.external_id && c.status !== 'completed')) {
    const updated = await fetch(`https://api.github.com/repos/${spec.repo}/check-runs/${check.id}`, { method: 'PATCH', headers,
      body: JSON.stringify({ status: 'completed', conclusion: 'cancelled', output: { title: `${spec.id} cancelled`, summary: 'The PR was merged or closed.' } }),
    });
    if (!updated.ok) throw new Error(`legacy check cancellation failed (${updated.status})`);
  }

}

/** Cross-repo executors cannot read a private source PR with their own Actions token. */
export async function cancellationState(request: Request, env: Env) {
  const body = await request.json() as { targetRepo: string; sourceRepo: string; pr: number; sha: string; ts: string; sig: string };
  const project = soleProject(env);
  if (body.sourceRepo !== project.repo || !Number.isSafeInteger(body.pr) || body.pr < 1
    || ![project.repo, ...pools(env).map((pool) => pool.repo)].includes(body.targetRepo)
    || !/^[a-f0-9]{40}$/.test(body.sha ?? '') || !Number.isFinite(Number(body.ts)) || Math.abs(Date.now() - Number(body.ts)) > 300_000) return new Response('invalid request', { status: 403 });
  const expected = await cancelSignature(body.targetRepo, body.sourceRepo, body.pr, body.sha, body.ts, env.RELAY_SECRET);
  if (!timingSafeEqual(expected, body.sig ?? '')) return new Response('bad signature', { status: 403 });
  const token = await installToken(env, body.sourceRepo, { pull_requests: 'read' });
  const response = await fetch(`https://api.github.com/repos/${body.sourceRepo}/pulls/${body.pr}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-cloud-relay' },
  });
  if (!response.ok) throw new Error(`PR state lookup failed (${response.status})`);
  const current = await response.json() as { state: string; head: { sha: string }; closed_at: string };
  return Response.json({ closed: current.state === 'closed' && current.head.sha === body.sha && Date.parse(current.closed_at) <= Number(body.ts) });
}
