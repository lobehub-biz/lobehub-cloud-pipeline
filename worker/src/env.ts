export interface Env {
  APP_ID: string;
  APP_PRIVATE_KEY: string;
  DAILY_CAP: string;
  /** Cloudflare Access app in front of the worker; lets a signed-in person retry without a link signature. */
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  GH_WEBHOOK_SECRET: string;
  KV: KVNamespace;
  LOGS: R2Bucket;
  MIRROR_REPO: string;
  /** JSON list of pools; falls back to the one repo above. */
  POOLS?: string;
  PRIVATE_REPO: string;
  RELAY_SECRET: string;
  ROOMS: DurableObjectNamespace<import('./room').LogRoom>;
  BOARD: DurableObjectNamespace<import('./board').PoolBoard>;
  VIEWER_BASE: string;
  WATCHDOG: Queue<WatchdogMessage>;
}

export interface WatchdogMessage {
  spec?: import('./env').JobSpec;
  /**
   * Absent for the timeout itself. `start` dispatches one job outside the webhook request — a push
   * needs eight of them and one request runs out of subrequests. `probe` asks whether a runner took
   * the job; `ensure` asks whether the checks were opened at all.
   */
  kind?: 'start' | 'probe' | 'ensure' | 'closed-pr';
  specs?: JobSpec[];
  generation?: string;
  closeVersion?: number;
  job: string;
  name?: string;
  repo: string;
  key: string;
  pr: number | null;
  sha: string;
  tries: number;
  base?: string | null;
  baseSha?: string | null;
  headRef?: string | null;
  installationId?: number;
  /** Pool that took the job, and every pool already tried for it. */
  pool?: string;
  tried?: string[];
  script?: string;
  args?: string;
  timeout?: number;
}

/** How often the watchdog checks capacity and runner readiness. */
export const PROBE_SECONDS = 60;
/** Allow runner/container setup before treating an unclaimed dispatch as unavailable. */
export const STARTUP_GRACE_SECONDS = 5 * 60;

/** How long after a push the checks must exist. A dropped event leaves none, and nothing retries it. */
export const ENSURE_SECONDS = 180;

/**
 * One entry per dispatched run. The list lives in KV under `jobs` rather than in code: jobs are
 * added per repository and change far more often than the worker does.
 */
export interface JobSpec {
  /** Unique per run; the log key and check name default to it. */
  id: string;
  /** Script under `.ci/jobs/` when it differs from the id (one script, several shards). */
  script?: string;
  /** Check name, when a required-check ruleset already matches one. Defaults to `relay / <id>`. */
  name?: string;
  /** Repo the job runs against, `owner/name`. */
  repo: string;
  /** Legacy deadline hint in seconds; new attempts have a 47 minute bounded runtime. */
  timeout?: number;
  /** Free-form argument passed to the script (a shard, for instance). */
  args?: string;
  /**
   * Pool ids this job may run on, the one to try first at the front. Absent means every pool, by
   * weight. List more than one: with a single pool, one runner that never starts fails the check.
   */
  pools?: string[];
}

export const JOBS_KEY = 'jobs';
/** Used when KV has no list yet, so a fresh deployment still has something to run. */
export const DEFAULT_JOBS: JobSpec[] = [
  { id: 'web-build', repo: 'lobehub-biz/lobehub-cloud' },
  { id: 'pr-gates', name: 'PR Gates', repo: 'lobehub-biz/lobehub-cloud' },
];

export const LABEL = 'ci:build';
/** A place a job can run. `repo` carries the workflow, `runsOn` the labels it needs. */
export type Pool = {
  id: string;
  repo: string;
  weight: number;
  runsOn: string[];
  /** Jobs allowed at once. A weight penalty only ranks a pool, it never stops it taking every job. */
  max?: number;
  /**
   * How GitHub charges for a minute here: a public repository's hosted minutes are free, a private
   * repository's are billed against the included quota, self-hosted runners cost GitHub nothing.
   * Absent means `paid` unless `runsOn` carries `self-hosted` — an unlisted pool claims no saving.
   */
  billing?: 'free' | 'paid' | 'own';
};

export function poolBilling(pool: Pool): 'free' | 'paid' | 'own' {
  return pool.billing ?? (pool.runsOn?.includes('self-hosted') ? 'own' : 'paid');
}

/** One pool until a second one exists. Order does not matter; the score decides. */
export const DEFAULT_POOLS: Pool[] = [
  { id: 'hosted', repo: 'lobehub-biz/lobehub-cloud-pipeline', weight: 10, runsOn: ['ubuntu-latest'] },
];

/**
 * Parsed pools. A malformed list falls back to the default rather than failing a webhook: a bad
 * pool config must never stop builds.
 */
export function pools(env: Env): Pool[] {
  if (!env.POOLS) return DEFAULT_POOLS;
  try {
    const parsed = JSON.parse(env.POOLS) as Pool[];
    return parsed.length ? parsed : DEFAULT_POOLS;
  } catch {
    return DEFAULT_POOLS;
  }
}

export const RUN_DEADLINE_SECONDS = 47 * 60;
