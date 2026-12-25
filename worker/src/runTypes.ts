/**
 * What `/r/<sha>/state` returns, shared by the worker (state.ts) and the page (worker/ui). Types
 * only, with no Workers imports, so the browser build can read them.
 */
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
