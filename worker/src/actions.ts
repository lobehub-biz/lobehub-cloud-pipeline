import { runAllowed } from './auth';
import type { Env, JobSpec } from './env';
import { installToken, pullFor } from './github';
import { pkey, projectById, soleProject, type Project } from './project';
import { projectJobs } from './projects';
import { rememberPr } from './records';
import { cancelAttempt, startJob } from './scheduling';

/**
 * What the run page's buttons do. Either a link signature or an Access session: the signature
 * expires with the link, a signed-in teammate does not, so an old timeout stays re-runnable.
 */
export type ActionDeps = {
  startJob: typeof startJob;
  cancelAttempt: (env: Env, key: string) => Promise<boolean>;
  installToken: typeof installToken;
  pullFor: typeof pullFor;
  closeRoom: (env: Env, key: string) => Promise<void>;
};
/** Ends the live stream: a cancelled job must stop looking live even though its runner may run on. */
const closeRoom = async (env: Env, key: string) => {
  await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/done`, { method: 'POST' });
};
const real: ActionDeps = { startJob, cancelAttempt, installToken, pullFor, closeRoom };

const json = (body: unknown, status = 200) => Response.json(body, { status });
const unfinished = async (env: Env, project: Project, sha: string, job: string) => (await env.KV.get(pkey(project, 'result', sha, job))) === 'running';

/** `/<action>/<project>/<sha>`, or the one-segment path written before projects were named. */
const target = (url: URL, env: Env): { project: Project; sha: string } | null => {
  const parts = url.pathname.split('/').slice(2).filter(Boolean);
  const sha = parts.pop() ?? '';
  if (!sha) return null;
  return { project: parts.length ? projectById(parts.join('/')) : soleProject(env), sha };
};

/**
 * Reruns a commit's jobs: `mode=failed` the ones that concluded failure, `mode=job&job=<id>` one
 * job, otherwise all. Old archives stay; the run page shows the newest attempt per job.
 */
export async function rerun(url: URL, request: Request, env: Env, deps: ActionDeps = real): Promise<Response> {
  const run = target(url, env);
  if (!run) return new Response('no sha', { status: 400 });
  const { project, sha } = run;
  if (!(await runAllowed(request, url, env, project, sha))) return new Response('bad signature or not signed in', { status: 403 });

  const mode = url.searchParams.get('mode');
  const only = url.searchParams.get('job');
  const installation = Number((await env.KV.get(pkey(project, 'installation'))) ?? 0);
  if (!installation) return new Response('no installation record; push once to record it', { status: 409 });

  const specs = await projectJobs(env, project.repo);
  if (mode === 'job' && !specs.some((spec) => spec.id === only)) return new Response('no such job in this run', { status: 404 });
  const targets: JobSpec[] = [];
  for (const spec of specs) {
    if (mode === 'job' && spec.id !== only) continue;
    if (mode === 'failed' && (await env.KV.get(pkey(project, 'result', sha, spec.id))) !== 'failure') continue;
    targets.push(spec);
  }
  if (!targets.length) return json({ started: 0, cancelled: 0 });

  // A rerun has no payload: recover the PR so the build still knows what to diff against, otherwise
  // the size gate has an empty base and fails on `origin/...HEAD`.
  const token = await deps.installToken(env, project.repo, { pull_requests: 'read' }, installation);
  const pull = await deps.pullFor(project.repo, sha, token).catch(() => null);
  if (pull) await rememberPr(env, pull.number, { title: pull.title, headRef: pull.headRef ?? undefined, author: pull.author });
  const payload = { sha, pr: pull?.number ?? null, base: pull?.base ?? null, baseSha: pull?.baseSha ?? null, headRef: pull?.headRef ?? null, installationId: installation };

  let cancelled = 0;
  for (const spec of targets) {
    const oldKey = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
    if (oldKey) {
      const wasRunning = await unfinished(env, project, sha, spec.id);
      if ((await deps.cancelAttempt(env, oldKey)) && wasRunning) cancelled++;
    }
    await deps.startJob(env, installation, spec, payload, true);
  }
  return json({ started: targets.length, cancelled });
}

/**
 * Closes one job's check, or every unfinished one (`job=all`), as cancelled. The App cannot cancel an
 * Actions run (only the workflow token can), so a runner already working finishes on its own; its
 * late result is refused by the board.
 */
export async function cancel(url: URL, request: Request, env: Env, deps: ActionDeps = real): Promise<Response> {
  const run = target(url, env);
  if (!run) return new Response('no sha', { status: 400 });
  const { project, sha } = run;
  if (!(await runAllowed(request, url, env, project, sha))) return new Response('bad signature or not signed in', { status: 403 });

  const only = url.searchParams.get('job') ?? 'all';
  let cancelled = 0;
  for (const spec of await projectJobs(env, project.repo)) {
    if (only !== 'all' && spec.id !== only) continue;
    const key = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
    if (!key || !(await unfinished(env, project, sha, spec.id))) continue;
    if (await deps.cancelAttempt(env, key)) cancelled++;
    await deps.closeRoom(env, key).catch(() => undefined);
  }
  return json({ cancelled });
}
