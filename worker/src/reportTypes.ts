/**
 * What `/pools/state` returns, shared by the worker (poolReport.ts) and the page (worker/ui).
 * Types only, with no Workers imports, so the browser build can read them.
 */
export type RangeKey = '24h' | '7d' | '30d';
export type ReportRange = { key: RangeKey; from: number; to: number; days: string[] };

export type PoolRow = {
  pool: string;
  hits: number;
  /** Share of all hits in the range, 0–1. */
  share: number;
  /** success ÷ (success + failure); null when neither happened. */
  successRate: number | null;
  timeouts: number;
  /** Not claimed within the grace period and moved to the next pool. */
  notStarted: number;
  avgQueueMs: number | null;
  avgRunMs: number | null;
  p95RunMs: number | null;
  /** Runner minutes in the range, each started attempt rounded up to the minute as GitHub bills. */
  minutes: number;
  /** List-price USD those minutes would cost if this pool were billed; only a free pool saves. */
  savedUsd: number;
};
export type JobRow = { job: string; hits: Record<string, number>; total: number; successRate: number | null; timeouts: number; avgRunMs: number | null };
/** One building repository: the project the work belongs to, and what its runs cost. */
export type ProjectRow = { project: string; hits: number; minutes: number; savedUsd: number };

export type PoolReport = {
  range: ReportRange;
  pools: string[];
  totals: { attempts: number; undispatched: number; successRate: number | null; timeouts: number; failovers: number; avgRunMs: number | null; minutes: number; savedUsd: number };
  days: { day: string; total: number; hits: Record<string, number> }[];
  poolRows: PoolRow[];
  projects: ProjectRow[];
  jobs: JobRow[];
  /** Days in the range not read this time: no rollup yet, and too many older records to read live. */
  pending: string[];
};
