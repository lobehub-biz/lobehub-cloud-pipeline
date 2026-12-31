import type { JobRow, PoolReport, PoolRow, ProjectRow, RangeKey, ReportRange } from './reportTypes';

/**
 * The pool report: which pool each attempt reached, and how each pool held up. Attempts are
 * grouped by the UTC day they were created, the same day as their `attempts/YYYY-MM-DD/` folder.
 * A day reduces to a `DaySummary` that merges exactly, so a finished day is stored once as a
 * rollup and never listed again.
 */
export type AttemptRow = {
  /** The repository the attempt builds — the project it belongs to. */
  repo?: string;
  job: string;
  pool?: string;
  result?: string;
  createdAt: number;
  dispatchedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  deadline?: 'no-runner' | 'no-report';
  summary?: string;
};

/** Attempts written before `repo` was kept say nothing about their project; they are labelled, not guessed. */
export const UNKNOWN_PROJECT = '未知';

type PoolAcc = { hits: number; success: number; failure: number; timeouts: number; notStarted: number; queueSum: number; queueN: number; runs: number[]; minutes: number };
type JobAcc = { hits: Record<string, number>; success: number; failure: number; timeouts: number; runSum: number; runN: number };
type ProjectAcc = { hits: number; minutes: Record<string, number> };
export type DaySummary = { day: string; attempts: number; undispatched: number; pools: Record<string, PoolAcc>; jobs: Record<string, JobAcc>; projects?: Record<string, ProjectAcc> };

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const DAYS: Record<RangeKey, number> = { '24h': 1, '7d': 7, '30d': 30 };

/**
 * Time GitHub bills that an attempt cannot see: `startedAt` is reported by the workflow's first
 * step, after the runner and its Postgres container are set up, and `finishedAt` by its last, before
 * the containers stop. Measured on 299 public-pool jobs, 2026-12-26 to 30: 28 s before (p95 32) and
 * 5 s after (p95 8). Against GitHub's own usage for those days the report read 12% low without it and
 * 4% low with it. Measure again when the workflow's services or its first step change.
 */
export const RUNNER_OVERHEAD_MS = 33_000;

/**
 * Hosted-runner minutes this attempt costs, rounded the way GitHub bills: each job that started
 * rounds up to the whole minute, so a 10-second job is one minute. Attempts that never reached a
 * runner (no `startedAt`) cost nothing. Records written before `startedAt` was kept undercount.
 */
export function billedMinutes(row: AttemptRow) {
  if (!row.startedAt || !row.finishedAt) return 0;
  return Math.max(1, Math.ceil((row.finishedAt - row.startedAt + RUNNER_OVERHEAD_MS) / MINUTE_MS));
}

/**
 * GitHub's list price for a standard hosted Linux minute (`actions_linux`), the same as on our bill:
 * https://docs.github.com/en/billing/reference/actions-runner-pricing.
 * A public repository's minutes are free, so every minute spent on a `free` pool instead of a paid
 * one saves this much. One constant, never stored: the money is derived on read, so a price or policy change is one edit, not a migration — and if
 * free public minutes go away, this is the line that stops being true.
 */
export const HOSTED_USD_PER_MINUTE = 0.006;

/** How each pool is billed. A pool missing here saves nothing: never claim a saving unverified. */
export type Billing = Record<string, 'free' | 'paid' | 'own'>;

/**
 * Records written before `deadline` existed say so only in their summary. Remove this, and the
 * `summary` field of AttemptRow, after 2027-01-26: by then every record in the 30-day window has the field.
 */
const LEGACY_DEADLINE = ['did not report before the deadline', 'No runner picked up the job before the deadline'];

export function timedOut(row: AttemptRow) {
  return Boolean(row.deadline) || LEGACY_DEADLINE.some((sentence) => row.summary?.includes(sentence));
}

export function utcDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 24h is a sliding window; 7d and 30d are whole UTC days ending today. */
export function rangeOf(key: RangeKey, now: number): ReportRange {
  const from = key === '24h' ? now - DAY_MS : Date.parse(utcDay(now - (DAYS[key] - 1) * DAY_MS));
  const days: string[] = [];
  for (let t = Date.parse(utcDay(from)); t <= now; t += DAY_MS) days.push(utcDay(t));
  return { key, from, to: now, days };
}

export function summarizeDay(day: string, rows: AttemptRow[]): DaySummary {
  const summary: DaySummary = { day, attempts: 0, undispatched: 0, pools: {}, jobs: {}, projects: {} };
  for (const row of rows) {
    summary.attempts++;
    if (!row.pool) {
      summary.undispatched++;
      continue;
    }
    const pool = (summary.pools[row.pool] ??= { hits: 0, success: 0, failure: 0, timeouts: 0, notStarted: 0, queueSum: 0, queueN: 0, runs: [], minutes: 0 });
    const job = (summary.jobs[row.job] ??= { hits: {}, success: 0, failure: 0, timeouts: 0, runSum: 0, runN: 0 });
    const project = (summary.projects![row.repo ?? ''] ??= { hits: 0, minutes: {} });
    const minutes = billedMinutes(row);
    pool.hits++;
    pool.minutes += minutes;
    project.hits++;
    project.minutes[row.pool] = (project.minutes[row.pool] ?? 0) + minutes;
    job.hits[row.pool] = (job.hits[row.pool] ?? 0) + 1;
    if (row.result === 'success') {
      pool.success++;
      job.success++;
    } else if (row.result === 'failure') {
      pool.failure++;
      job.failure++;
    } else if (row.result === 'not-started') pool.notStarted++;
    if (timedOut(row)) {
      pool.timeouts++;
      job.timeouts++;
    }
    if (row.dispatchedAt) {
      pool.queueSum += row.dispatchedAt - row.createdAt;
      pool.queueN++;
    }
    if (row.startedAt && row.finishedAt) {
      const run = row.finishedAt - row.startedAt;
      pool.runs.push(run);
      job.runSum += run;
      job.runN++;
    }
  }
  return summary;
}

const rate = (success: number, failure: number) => (success + failure ? success / (success + failure) : null);
const average = (sum: number, n: number) => (n ? sum / n : null);

/** Nearest-rank 95th percentile. */
function p95(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1];
}

/** The report for `range` from its days' summaries; a day without one counts as empty. */
export function mergeDays(days: DaySummary[], range: ReportRange, poolOrder: string[], billing: Billing = {}): PoolReport {
  const byDay = new Map(days.map((day) => [day.day, day]));
  const seen = new Set(days.flatMap((day) => Object.keys(day.pools)));
  const pools = [...poolOrder, ...[...seen].filter((id) => !poolOrder.includes(id)).sort()];

  const poolAcc = new Map(pools.map((id) => [id, { hits: 0, success: 0, failure: 0, timeouts: 0, notStarted: 0, queueSum: 0, queueN: 0, runs: [] as number[], minutes: 0 }]));
  const jobAcc = new Map<string, JobAcc>();
  let attempts = 0;
  let undispatched = 0;
  for (const day of days) {
    attempts += day.attempts;
    undispatched += day.undispatched;
    for (const [id, acc] of Object.entries(day.pools)) {
      const total = poolAcc.get(id)!;
      total.hits += acc.hits;
      total.success += acc.success;
      total.failure += acc.failure;
      total.timeouts += acc.timeouts;
      total.notStarted += acc.notStarted;
      total.queueSum += acc.queueSum;
      total.queueN += acc.queueN;
      // Rollups written before `minutes` existed have no field: they count as zero, not NaN.
      total.minutes += acc.minutes ?? 0;
      total.runs.push(...acc.runs);
    }
    for (const [name, acc] of Object.entries(day.jobs)) {
      const total = jobAcc.get(name) ?? { hits: Object.fromEntries(pools.map((id) => [id, 0])), success: 0, failure: 0, timeouts: 0, runSum: 0, runN: 0 };
      for (const [id, n] of Object.entries(acc.hits)) total.hits[id] += n;
      total.success += acc.success;
      total.failure += acc.failure;
      total.timeouts += acc.timeouts;
      total.runSum += acc.runSum;
      total.runN += acc.runN;
      jobAcc.set(name, total);
    }
  }

  const projectAcc = new Map<string, ProjectAcc>();
  for (const day of days) {
    // A rollup written before `projects` existed carries none: it contributes nothing here.
    for (const [id, acc] of Object.entries(day.projects ?? {})) {
      const total = projectAcc.get(id) ?? { hits: 0, minutes: {} };
      total.hits += acc.hits;
      for (const [id, minutes] of Object.entries(acc.minutes)) total.minutes[id] = (total.minutes[id] ?? 0) + minutes;
      projectAcc.set(id, total);
    }
  }
  const projectRows: ProjectRow[] = [...projectAcc.entries()]
    .map(([id, acc]) => ({
      project: id || UNKNOWN_PROJECT,
      hits: acc.hits,
      minutes: Object.values(acc.minutes).reduce((sum, n) => sum + n, 0),
      savedUsd: Object.entries(acc.minutes).reduce((sum, [pool, n]) => sum + (billing[pool] === 'free' ? n * HOSTED_USD_PER_MINUTE : 0), 0),
    }))
    .sort((a, b) => b.minutes - a.minutes || b.hits - a.hits || a.project.localeCompare(b.project));

  const allHits = [...poolAcc.values()].reduce((sum, acc) => sum + acc.hits, 0);
  const poolRows: PoolRow[] = pools.map((id) => {
    const acc = poolAcc.get(id)!;
    return {
      pool: id,
      hits: acc.hits,
      share: allHits ? acc.hits / allHits : 0,
      successRate: rate(acc.success, acc.failure),
      timeouts: acc.timeouts,
      notStarted: acc.notStarted,
      avgQueueMs: average(acc.queueSum, acc.queueN),
      avgRunMs: average(acc.runs.reduce((sum, run) => sum + run, 0), acc.runs.length),
      p95RunMs: p95(acc.runs),
      minutes: acc.minutes,
      savedUsd: billing[id] === 'free' ? acc.minutes * HOSTED_USD_PER_MINUTE : 0,
    };
  });
  const jobs: JobRow[] = [...jobAcc.entries()]
    .map(([job, acc]) => {
      const total = Object.values(acc.hits).reduce((sum, n) => sum + n, 0);
      return { job, hits: acc.hits, total, successRate: rate(acc.success, acc.failure), timeouts: acc.timeouts, avgRunMs: average(acc.runSum, acc.runN) };
    })
    .sort((a, b) => b.total - a.total || a.job.localeCompare(b.job));
  const all = [...poolAcc.values()];
  const runs = all.flatMap((acc) => acc.runs);
  const savedUsd = poolRows.reduce((sum, row) => sum + row.savedUsd, 0);

  return {
    range,
    pools,
    totals: {
      attempts,
      undispatched,
      successRate: rate(all.reduce((sum, acc) => sum + acc.success, 0), all.reduce((sum, acc) => sum + acc.failure, 0)),
      timeouts: all.reduce((sum, acc) => sum + acc.timeouts, 0),
      failovers: all.reduce((sum, acc) => sum + acc.notStarted, 0),
      avgRunMs: average(runs.reduce((sum, run) => sum + run, 0), runs.length),
      minutes: all.reduce((sum, acc) => sum + acc.minutes, 0),
      savedUsd,
    },
    days: range.days.map((day) => {
      const summary = byDay.get(day);
      const hits: Record<string, number> = Object.fromEntries(pools.map((id) => [id, 0]));
      for (const [id, acc] of Object.entries(summary?.pools ?? {})) hits[id] = acc.hits;
      return { day, total: summary?.attempts ?? 0, hits };
    }),
    poolRows,
    projects: projectRows,
    jobs,
    pending: [],
  };
}

/** The report straight from attempts: those inside the range, grouped by UTC day. */
export function summarize(rows: AttemptRow[], range: ReportRange, poolOrder: string[], billing: Billing = {}): PoolReport {
  const byDay = new Map<string, AttemptRow[]>();
  for (const row of rows) {
    if (row.createdAt < range.from || row.createdAt > range.to) continue;
    const day = utcDay(row.createdAt);
    const list = byDay.get(day);
    if (list) list.push(row);
    else byDay.set(day, [row]);
  }
  return mergeDays([...byDay].map(([day, dayRows]) => summarizeDay(day, dayRows)), range, poolOrder, billing);
}
