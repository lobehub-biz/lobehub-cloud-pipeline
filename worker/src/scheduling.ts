import { dispatchSignature, hmac, logSignature, timingSafeEqual } from './crypto';
import { pools, PROBE_SECONDS, RUN_DEADLINE_SECONDS, STARTUP_GRACE_SECONDS, type Env, type JobSpec, type WatchdogMessage } from './env';
import { closeCheck, createCheckRetrying, dispatch, installToken } from './github';
import { reconcile } from './reconcile';
import { recordAttempt } from './records';
import { logKey, parseLogKey, pkey, projectOf, runMessage, runPath, slotKey, soleProject, type Project } from './project';
import { jobPools } from './projects';
import { reportRow } from './rollup';

export type Run = { sha: string; pr: number | null; base: string | null; baseSha: string | null; headRef: string | null; installationId?: number; generation?: string };
export type Attempt = Run & {
  key: string; job: string; name: string; repo: string; checkId: number; pool?: string;
  script?: string; args?: string; timeout?: number; pools?: string[]; tried: string[]; createdAt: number;
  runUrl?: string; runner?: string; dispatchedAt?: number; startedAt?: number; finishedAt?: number; result?: string; summary?: string;
  /** Set when the watchdog closed the attempt at its deadline: nobody claimed it, or the runner never reported. */
  deadline?: 'no-runner' | 'no-report';
};
const TTL = 7 * 86_400;
const checkName = (spec: JobSpec) => spec.name ?? `relay / ${spec.id}`;
const storeKey = (key: string) => `attempt:${key}`;

export async function boardCall(env: Env, action: string, key: string, values: Record<string, string | string[]> = {}): Promise<any> {
  const url = new URL(`https://board/${action}`);
  url.searchParams.set('key', key);
  for (const [name, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(name, v);
  }
  const res = await env.BOARD.get(env.BOARD.idFromName('pools')).fetch(url.toString());
  if (!res.ok) throw new Error(`pool board failed: ${res.status}`);
  return res.json();
}

async function save(env: Env, attempt: Attempt) {
  await env.KV.put(storeKey(attempt.key), JSON.stringify(attempt), { expirationTtl: TTL });
  // Durable, per-attempt records keep pool history after a check summary is replaced.
  const day = new Date(attempt.createdAt).toISOString().slice(0, 10);
  await env.LOGS.put(`attempts/${day}/${attempt.key.split('/').pop()}.json`, JSON.stringify(attempt), {
    httpMetadata: { contentType: 'application/json' },
    // The pool report lists a day with these instead of reading every record.
    customMetadata: { row: JSON.stringify(reportRow(attempt)) },
  });
}

export async function patchCheck(env: Env, attempt: Attempt, result?: string, summary?: string) {
  const token = await installToken(env, attempt.repo, { checks: 'write' }, attempt.installationId);
  const response = await fetch(`https://api.github.com/repos/${attempt.repo}/check-runs/${attempt.checkId}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'lobehub-cloud-relay', accept: 'application/vnd.github+json' },
    body: JSON.stringify({
      ...(result ? { status: 'completed', conclusion: result } : {}),
      output: { title: result ? `${attempt.job} ${result}` : 'running', summary: summary ??
        `\`${attempt.sha}\`${attempt.pr ? ` · #${attempt.pr}` : ''}\n\npool: ${attempt.pool ?? 'waiting for capacity'}\n\n${attempt.runUrl ? `Run: ${attempt.runUrl}\n\n` : ''}${attempt.result ? `Result: ${attempt.result}\n\n` : ''}Retry and logs: ${await runUrl(env, projectOf(attempt.repo), attempt.sha, attempt.job)}` },
    }),
  });
  if (!response.ok) throw new Error(`check update failed (${response.status})`);
}

async function runUrl(env: Env, project: Project, sha: string, job?: string) {
  const exp = Math.floor(Date.now() / 1000) + TTL;
  const url = `${env.VIEWER_BASE}${runPath(project, sha)}?exp=${exp}&sig=${await logSignature(runMessage(project, sha), exp, env.RELAY_SECRET)}`;
  return job ? `${url}#job=${encodeURIComponent(job)}` : url;
}

function message(attempt: Attempt, kind?: WatchdogMessage['kind']): WatchdogMessage {
  return { ...attempt, kind, tries: 0 };
}

/** Opens exactly one named check; all attempts, including timeouts, update its id using the App. */
export async function startJob(env: Env, installationId: number | undefined, spec: JobSpec, run: Run, force = false) {
  const project = projectOf(spec.repo);
  if (run.pr) {
    if ((await boardCall(env, 'pr-status', '', { pr: String(run.pr), project: project.id })).closed) return;
    const head = await env.KV.get(pkey(project, 'head', run.pr));
    if (head && head !== run.sha) return;
  }
  if (run.generation) {
    const previous = await boardCall(env, 'status', '', { project: project.id, slot: slotKey(project, run.sha, spec.id) });
    if (previous.current && previous.generation !== run.generation) await cancelAttempt(env, previous.current);
  }
  let key = logKey(project, spec.id, run.sha, Date.now(), crypto.randomUUID());
  const registration = await boardCall(env, 'register', key, { project: project.id, slot: slotKey(project, run.sha, spec.id), force: String(force), ...(run.generation ? { generation: run.generation } : {}) });
  if (!registration.accepted) {
    const raw = await env.KV.get(storeKey(registration.key));
    if (raw) {
      const prior: Attempt = JSON.parse(raw);
      if (!prior.finishedAt) {
        await boardCall(env, 'activate', prior.key, { project: project.id, slot: slotKey(project, prior.sha, prior.job) });
        await env.WATCHDOG.send(message(prior, 'probe'), { delaySeconds: PROBE_SECONDS });
        await env.WATCHDOG.send(message(prior), { delaySeconds: RUN_DEADLINE_SECONDS });
      }
    } else {
      await env.WATCHDOG.send({ ...run, kind: 'start', spec, job: spec.id, repo: spec.repo, key: '', tries: 0 }, { delaySeconds: PROBE_SECONDS });
    }
    return;
  }
  key = registration.key;
  const token = await installToken(env, spec.repo, { checks: 'write' }, installationId);
  const checkId = await createCheckRetrying(env, token, spec.repo, run.sha, checkName(spec), {
    externalId: key, detailsUrl: await runUrl(env, project, run.sha, spec.id), status: 'in_progress', title: 'waiting for a runner',
    summary: 'Waiting for pool capacity. The relay will record each dispatch and its runner.',
  });
  const attempt: Attempt = { ...run, installationId, key, checkId, job: spec.id, name: checkName(spec), repo: spec.repo,
    script: spec.script, args: spec.args, timeout: spec.timeout, pools: spec.pools, tried: [], createdAt: Date.now() };
  await env.KV.put(pkey(project, 'runkey', run.sha, spec.id), key, { expirationTtl: TTL });
  await env.KV.put(pkey(project, 'result', run.sha, spec.id), 'running', { expirationTtl: TTL });
  await save(env, attempt);
  await recordAttempt(env, run.sha, spec.id, key);
  await boardCall(env, 'activate', key, { project: project.id, slot: slotKey(project, run.sha, spec.id) });
  await env.WATCHDOG.send(message(attempt), { delaySeconds: RUN_DEADLINE_SECONDS });
  await sendAttempt(env, attempt);
}

async function sendAttempt(env: Env, attempt: Attempt) {
  const project = projectOf(attempt.repo);
  if (attempt.pr && (await boardCall(env, 'pr-status', '', { pr: String(attempt.pr), project: project.id })).closed) {
    await cancelAttempt(env, attempt.key);
    return;
  }
  // A project or a job may be restricted to some pools; the others are excluded exactly like pools it already tried.
  const { ids, ordered } = await jobPools(env, attempt.repo, attempt.pools);
  const exclude = [...attempt.tried, ...pools(env).map((pool) => pool.id).filter((id) => !ids.includes(id))];
  let poolId: string | null = null;
  // In order, the first pool with room; without an order the board ranks them by weight.
  for (const wanted of ordered ? ids : [undefined]) {
    ({ pool: poolId } = await boardCall(env, 'take', attempt.key, { exclude, slot: slotKey(project, attempt.sha, attempt.job), project: project.id,
      ...(wanted ? { pool: wanted } : {}), ...(attempt.pr ? { pr: String(attempt.pr) } : {}) }));
    if (poolId) break;
  }
  if (!poolId) {
    // Capacity is a queue, not permission to violate a limit. A bounded deadline still owns it.
    await save(env, attempt);
    await env.WATCHDOG.send(message(attempt, 'probe'), { delaySeconds: PROBE_SECONDS });
    return;
  }
  const pool = pools(env).find((candidate) => candidate.id === poolId)!;
  attempt.pool = pool.id;
  attempt.tried = [...attempt.tried, pool.id];
  attempt.dispatchedAt = Date.now();
  await save(env, attempt);
  await env.KV.put(pkey(project, 'poolof', attempt.sha, attempt.job), pool.id, { expirationTtl: TTL });
  try {
    const ts = String(attempt.dispatchedAt);
    const token = await installToken(env, pool.repo, { contents: 'write' }, attempt.installationId);
    await dispatch(env, pool.repo, token, {
      key: attempt.key,
      sig: await dispatchSignature(attempt.repo, attempt.sha, attempt.job, ts, env.RELAY_SECRET),
      ctx: { job: attempt.job, repo: attempt.repo, script: attempt.script ?? attempt.job, name: attempt.name,
        args: attempt.args ?? '', base: attempt.base, baseSha: attempt.baseSha, headRef: attempt.headRef,
        pr: attempt.pr, sha: attempt.sha, ts, runsOn: JSON.stringify(pool.runsOn) },
    });
  } catch (error) {
    await boardCall(env, 'release', attempt.key, { pool: pool.id, outcome: 'infra-failure', project: project.id });
    attempt.result = 'dispatch-failed';
    attempt.finishedAt = Date.now();
    await save(env, attempt);
    console.log(`dispatch failed for ${attempt.job}/${pool.id}: ${error instanceof Error ? error.message : error}`);
    await nextAttempt(env, attempt);
    return;
  }
  await env.WATCHDOG.send(message(attempt, 'probe'), { delaySeconds: PROBE_SECONDS });
  await env.WATCHDOG.send(message(attempt), { delaySeconds: RUN_DEADLINE_SECONDS });
  await patchCheck(env, attempt).catch((error) => console.log(`pool summary update pending: ${error.message}`));
}

async function nextAttempt(env: Env, previous: Attempt) {
  const { ids } = await jobPools(env, previous.repo, previous.pools);
  if (ids.every((id) => previous.tried.includes(id))) {
    await terminal(env, previous, 'failure', 'No configured pool accepted this job. Retry from the run page.');
    return;
  }
  const project = projectOf(previous.repo);
  const attempt: Attempt = { ...previous, key: logKey(project, previous.job, previous.sha, Date.now(), crypto.randomUUID()),
    pool: undefined, result: undefined, finishedAt: undefined, dispatchedAt: undefined, startedAt: undefined, runUrl: undefined, runner: undefined, createdAt: Date.now() };
  // Persist recovery messages before publishing a new current key. If any later write fails,
  // that key already has its own probe and deadline; the board's slot repairs a stale KV pointer.
  await save(env, attempt);
  await env.WATCHDOG.send(message(attempt, 'probe'), { delaySeconds: PROBE_SECONDS });
  await env.WATCHDOG.send(message(attempt), { delaySeconds: RUN_DEADLINE_SECONDS });
  const advanced = await boardCall(env, 'advance', previous.key, { project: project.id, slot: slotKey(project, previous.sha, previous.job), next: attempt.key });
  if (!advanced.accepted) return;
  await recordAttempt(env, attempt.sha, attempt.job, attempt.key);
  await env.KV.put(pkey(project, 'runkey', attempt.sha, attempt.job), attempt.key, { expirationTtl: TTL });
  await sendAttempt(env, attempt);
}

async function terminal(env: Env, attempt: Attempt, result: 'success' | 'failure' | 'cancelled', summary?: string, closedVersion?: number) {
  const project = projectOf(attempt.repo);
  const settled = await boardCall(env, 'settle', attempt.key, { project: project.id, slot: slotKey(project, attempt.sha, attempt.job), outcome: result, ...(closedVersion === undefined ? {} : { closedVersion: String(closedVersion), pr: String(attempt.pr) }) });
  if (!settled.accepted) return;
  result = settled.result;
  attempt.result = result;
  attempt.finishedAt = Date.now();
  if (summary) attempt.summary = summary;
  // Do not write done before GitHub acknowledges the update. An outage must remain retryable.
  await save(env, attempt);
  await patchCheck(env, attempt, result, summary);
  await boardCall(env, 'release', attempt.key, { outcome: result, project: project.id });
  await env.KV.put(pkey(project, 'result', attempt.sha, attempt.job), result, { expirationTtl: TTL });
  await env.KV.put(pkey(project, 'done', attempt.sha, attempt.job), attempt.key, { expirationTtl: TTL });
}

export async function handleWatchdog(env: Env, body: WatchdogMessage) {
  const project = projectOf(body.repo);
  const raw = await env.KV.get(storeKey(body.key));
  if (!raw) {
    const generation = await boardCall(env, 'status', body.key, { project: project.id, slot: slotKey(project, body.sha, body.job) });
    if (generation.current && generation.current !== body.key) return;
    if (body.pr && (await boardCall(env, 'pr-status', '', { pr: String(body.pr), project: project.id })).closed) return;
    // Repair old App checks from an already-reported terminal result, never infer success from age.
    if ((await env.KV.get(pkey(project, 'runkey', body.sha, body.job))) === body.key) {
      const result = await env.KV.get(pkey(project, 'result', body.sha, body.job));
      if (['success', 'failure', 'cancelled'].includes(result ?? '')) await reconcile(env, body.sha, true);
      else if (!body.kind) {
        const token = await installToken(env, body.repo, { checks: 'write' }, body.installationId);
        await closeCheck(env, token, body.repo, body.sha, body.name || `relay / ${body.job}`, {
          conclusion: 'failure', title: `${body.job} timed out`, summary: 'The legacy executor did not report a result before its deadline. Retry from the run page.',
        }, runPath(project, body.sha));
        await env.KV.put(pkey(project, 'result', body.sha, body.job), 'failure', { expirationTtl: TTL });
        await env.KV.put(pkey(project, 'done', body.sha, body.job), body.key, { expirationTtl: TTL });
      }
    }
    return;
  }
  const attempt: Attempt = JSON.parse(raw);
  if (body.pr && (await boardCall(env, 'pr-status', '', { pr: String(body.pr), project: project.id })).closed) {
    await cancelAttempt(env, body.key);
    return;
  }
  const status = await boardCall(env, 'status', body.key, { project: project.id, slot: slotKey(project, body.sha, body.job) });
  if (status.current !== body.key) return;
  if ((await env.KV.get(pkey(project, 'runkey', body.sha, body.job))) !== body.key) {
    await env.KV.put(pkey(project, 'runkey', body.sha, body.job), body.key, { expirationTtl: TTL });
  }
  if ((await env.KV.get(pkey(project, 'done', body.sha, body.job))) === body.key) return;
  if (status.result) {
    await terminal(env, attempt, status.result);
    return;
  }
  if (attempt.finishedAt && attempt.result && ['not-started', 'dispatch-failed'].includes(attempt.result)) {
    await nextAttempt(env, attempt);
    return;
  }
  if (attempt.finishedAt && attempt.result) {
    await terminal(env, attempt, attempt.result as 'success' | 'failure' | 'cancelled');
    return;
  }
  const { lease, closed } = status;
  if (closed) return;
  if (body.kind === 'probe') {
    if (lease?.started) return;
    if (!attempt.pool) {
      if (Date.now() - attempt.createdAt > 15 * 60_000) {
        await terminal(env, attempt, 'failure', 'No pool capacity became available within 15 minutes.');
      } else await sendAttempt(env, attempt);
      return;
    }
    // GitHub allocates the runner before setup and service containers; the first step may be minutes later.
    if (Date.now() - (attempt.dispatchedAt ?? attempt.createdAt) < STARTUP_GRACE_SECONDS * 1000) {
      await env.WATCHDOG.send(message(attempt, 'probe'), { delaySeconds: PROBE_SECONDS });
      return;
    }
    // Atomic against /started: either this expires the queued attempt, or the runner owns it.
    const { accepted } = await boardCall(env, 'expire', body.key, { pool: attempt.pool, outcome: 'infra-failure', project: project.id });
    if (!accepted && lease) return;
    attempt.result = 'not-started';
    attempt.finishedAt = Date.now();
    await save(env, attempt);
    await nextAttempt(env, attempt);
    return;
  }
  // Once execution starts, a timeout never dispatches a second copy of the same work.
  await boardCall(env, 'release', body.key, { outcome: 'infra-failure', project: project.id });
  attempt.deadline = lease?.started ? 'no-report' : 'no-runner';
  await terminal(env, attempt, 'failure', lease?.started
    ? 'The runner started but did not report before the deadline.' : 'No runner picked up the job before the deadline.');
}

async function readAttempt(request: Request, url: URL, prefix: string, env: Env) {
  const key = url.pathname.slice(prefix.length);
  if (!timingSafeEqual(await hmac(key, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) return null;
  const raw = await env.KV.get(storeKey(key));
  if (!raw) return null;
  const attempt: Attempt = JSON.parse(raw);
  if ((await env.KV.get(pkey(projectOf(attempt.repo), 'runkey', attempt.sha, attempt.job))) !== key) return null;
  return attempt;
}

export async function started(request: Request, url: URL, env: Env) {
  const attempt = await readAttempt(request, url, '/started/', env);
  if (!attempt) return legacyReport(request, url, env, 'started');
  if (attempt.pr && (await boardCall(env, 'pr-status', '', { pr: String(attempt.pr), project: projectOf(attempt.repo).id })).closed) return new Response('PR is closed', { status: 409 });
  const owner = url.searchParams.get('run') ?? '';
  if (!owner) return new Response('run identity required', { status: 400 });
  const { accepted } = await boardCall(env, 'start', attempt.key, { owner, pool: attempt.pool!, project: projectOf(attempt.repo).id });
  if (!accepted) return new Response('attempt already claimed or superseded', { status: 409 });
  attempt.startedAt ??= Date.now();
  attempt.runUrl = owner;
  attempt.runner = url.searchParams.get('runner') ?? '';
  await save(env, attempt);
  await env.KV.put(pkey(projectOf(attempt.repo), 'started', attempt.sha, attempt.job), attempt.key, { expirationTtl: TTL });
  return new Response('ok');
}

export async function done(request: Request, url: URL, env: Env) {
  const attempt = await readAttempt(request, url, '/done/', env);
  if (!attempt) return legacyReport(request, url, env, 'done');
  const owner = url.searchParams.get('run') ?? '';
  const { lease, closed } = await boardCall(env, 'status', attempt.key, { project: projectOf(attempt.repo).id });
  if (closed?.owner === owner && closed.outcome === url.searchParams.get('result')) return new Response('ok');
  if (!owner || lease?.owner !== owner) return new Response('not the execution owner', { status: 409 });
  const result = url.searchParams.get('result');
  if (!['success', 'failure', 'cancelled'].includes(result ?? '')) return new Response('invalid result', { status: 400 });
  // A scope skip still passes the check; only the run page tells it apart from a real pass.
  if (result === 'success' && url.searchParams.get('skipped') === '1') {
    await env.KV.put(pkey(projectOf(attempt.repo), 'skipped', attempt.sha, attempt.job), attempt.key, { expirationTtl: TTL });
  }
  await terminal(env, attempt, result as 'success' | 'failure' | 'cancelled');
  await env.ROOMS.get(env.ROOMS.idFromName(attempt.key)).fetch(`https://room/${attempt.key}/done`, { method: 'POST' });
  return new Response('ok');
}

export async function cancelAttempt(env: Env, key: string, closedVersion?: number) {
  const raw = await env.KV.get(storeKey(key));
  if (!raw) return false;
  const attempt: Attempt = JSON.parse(raw);
  if ((await env.KV.get(pkey(projectOf(attempt.repo), 'done', attempt.sha, attempt.job))) === key) return true;
  if (attempt.finishedAt && ['success', 'failure', 'cancelled'].includes(attempt.result ?? '')) {
    await terminal(env, attempt, attempt.result as 'success' | 'failure' | 'cancelled', undefined, closedVersion);
    return true;
  }
  await terminal(env, attempt, 'cancelled', 'Superseded by a newer commit or an explicit retry.', closedVersion);
  return true;
}

/** Compatibility is limited to an authenticated current legacy key, never a superseded attempt. */
async function legacyReport(request: Request, url: URL, env: Env, action: 'started' | 'done') {
  const key = url.pathname.slice(`/${action}/`.length);
  if (!timingSafeEqual(await hmac(key, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) return new Response('bad signature', { status: 403 });
  const parsed = parseLogKey(key);
  const sha = parsed?.sha;
  const job = parsed?.job;
  const project = parsed?.project ?? soleProject(env);
  if (!sha || !job || (await env.KV.get(pkey(project, 'runkey', sha, job))) !== key || await env.KV.get(storeKey(key))) {
    return new Response('unknown or superseded attempt', { status: 409 });
  }
  if (action === 'started') {
    await env.KV.put(pkey(project, 'started', sha, job), key, { expirationTtl: TTL });
    return new Response('ok');
  }
  const result = url.searchParams.get('result');
  if (!['success', 'failure', 'cancelled'].includes(result ?? '')) return new Response('invalid result', { status: 400 });
  await reconcile(env, sha, true, { key, result: result! });
  await env.KV.put(pkey(project, 'result', sha, job), result!, { expirationTtl: TTL });
  await env.KV.put(pkey(project, 'done', sha, job), key, { expirationTtl: TTL });
  await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/done`, { method: 'POST' });
  return new Response('ok');
}
