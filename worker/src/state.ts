import { logSignature } from './crypto';
import { STARTUP_GRACE_SECONDS, type Env } from './env';
import { jobSpecs } from './jobs';
import { LINK_TTL } from './links';
import { attemptKeys, prMeta } from './records';
import { boardCall, type Attempt } from './scheduling';

/**
 * Everything the run page draws, in one read. The page polls it every few seconds while any job
 * is unfinished, so it reads only per-job records and the last few attempts, never a listing.
 */
const CAPACITY_WAIT_MS = 15 * 60_000;
const HISTORY = 5;

export type JobResult = 'pending' | 'queued' | 'running' | 'success' | 'failure' | 'cancelled' | 'skipped';
export type JobState = {
  id: string; name: string; result: JobResult; phase?: 'capacity' | 'claim' | 'running';
  attempt: number; attempts: { key: string; result?: string; createdAt?: number; archiveUrl?: string }[];
  pool?: string; runner?: string; runUrl?: string; key?: string;
  /** Why a job ended without its own output: the watchdog's or a cancellation's summary. */
  note?: string; started?: boolean;
  createdAt?: number; dispatchedAt?: number; startedAt?: number; finishedAt?: number;
  capacityEndsAt?: number; graceEndsAt?: number;
  logUrl: string; watchUrl?: string; archiveUrl?: string; artifactUrl?: string;
};
export type RunState = {
  run: { sha: string; pr: number | null; title?: string; headRef?: string; author?: string; startedAt?: number };
  jobs: JobState[];
  pools: { id: string; busy: number; max?: number; circuitUntil?: number }[];
};

const readAttempt = async (env: Env, key: string): Promise<Attempt | null> => {
  const raw = await env.KV.get(`attempt:${key}`);
  return raw ? (JSON.parse(raw) as Attempt) : null;
};

function shown(stored: string | null, attempt: Attempt | null, skipped: boolean): JobResult {
  if (stored === 'success') return skipped ? 'skipped' : 'success';
  if (stored === 'failure' || stored === 'cancelled' || stored === 'skipped') return stored;
  if (stored === 'running') return attempt?.startedAt ? 'running' : 'queued';
  return 'pending';
}

export async function runState(sha: string, env: Env, now = Date.now()): Promise<RunState> {
  const exp = Math.floor(now / 1000) + LINK_TTL;
  const sign = async (message: string) => `exp=${exp}&sig=${await logSignature(message, exp, env.RELAY_SECRET)}`;
  const runSig = await sign(`run/${sha}`);
  const prs: number[] = [];

  const jobs = await Promise.all((await jobSpecs(env)).map(async (spec): Promise<JobState> => {
    const [key, stored, skippedKey, keys] = await Promise.all([
      env.KV.get(`runkey:${sha}:${spec.id}`),
      env.KV.get(`result:${sha}:${spec.id}`),
      env.KV.get(`skipped:${sha}:${spec.id}`),
      attemptKeys(env, sha, spec.id),
    ]);
    const attempt = key ? await readAttempt(env, key) : null;
    const result = shown(stored, attempt, Boolean(key) && skippedKey === key);
    const finished = !['queued', 'running'].includes(result);
    const history = await Promise.all(keys.slice(-HISTORY).map(async (k) => {
      const record = k === key ? attempt : await readAttempt(env, k);
      return { key: k, result: record?.result, createdAt: record?.createdAt, ...(record?.finishedAt ? { archiveUrl: `/a/${k}?${await sign(k)}` } : {}) };
    }));

    const job: JobState = {
      id: spec.id, name: spec.name ?? spec.id, result,
      attempt: Math.max(keys.length, key ? 1 : 0), attempts: history,
      logUrl: `/log/${sha}/${spec.id}?${runSig}`,
    };
    if (attempt) {
      if (attempt.pr) prs.push(attempt.pr);
      job.started = Boolean(attempt.startedAt);
      if (finished && attempt.summary) job.note = attempt.summary;
      Object.assign(job, {
        key: attempt.key, pool: attempt.pool, runner: attempt.runner || undefined, runUrl: attempt.runUrl,
        createdAt: attempt.createdAt, dispatchedAt: attempt.dispatchedAt, startedAt: attempt.startedAt, finishedAt: attempt.finishedAt,
      });
    }
    if (!finished && attempt) {
      job.phase = attempt.startedAt ? 'running' : attempt.pool ? 'claim' : 'capacity';
      if (job.phase === 'capacity') job.capacityEndsAt = attempt.createdAt + CAPACITY_WAIT_MS;
      if (job.phase === 'claim') job.graceEndsAt = (attempt.dispatchedAt ?? attempt.createdAt) + STARTUP_GRACE_SECONDS * 1000;
      job.watchUrl = `/watch/${attempt.key}?${await sign(attempt.key)}`;
    }
    if (finished && attempt?.finishedAt) job.archiveUrl = `/a/${attempt.key}?${await sign(attempt.key)}`;
    if (spec.id === 'web-build' && result === 'success') {
      const bundle = `builds/${sha}/dist.tgz`;
      if (await env.LOGS.head(bundle)) job.artifactUrl = `/a/${bundle}?${await sign(bundle)}`;
    }
    return job;
  }));

  const pr = prs[0] ?? null;
  const meta = pr ? await prMeta(env, pr) : null;
  const started = jobs.map((j) => j.createdAt).filter((t): t is number => Boolean(t));
  const pools = await boardCall(env, 'occupancy', '').then((r) => r.pools ?? []).catch(() => []);

  return {
    run: { sha, pr, ...(meta ?? {}), ...(started.length ? { startedAt: Math.min(...started) } : {}) },
    jobs,
    pools,
  };
}
