/**
 * The shapes the dispatcher and the workflow agree on.
 *
 * Kept in one place so a field added on either side fails here first, rather than at run time on a
 * payroll commit. Nothing here reads the network.
 */

/** One job, as the KV list holds it. */
export type JobSpec = {
  /** Unique per dispatch; also the log key's second segment. */
  id: string;
  /** The repository the check is reported on. */
  repo: string;
  /** Script under `.ci/jobs/`, when it differs from the id (shards). */
  script?: string;
  /** Arguments for that script, in one string. */
  args?: string;
  /** Check name. Required rulesets match names, so it survives a rename. */
  name?: string;
  /** Seconds before the watchdog first looks. */
  timeout?: number;
  /** Pool ids it may run on, in the order to try them. Absent means every pool, by weight. */
  pools?: string[];
};

/** What the dispatch carries: the context a stage runs with. */
export type DispatchContext = {
  job: string;
  repo: string;
  script: string;
  name: string;
  args: string;
  base: string | null;
  baseSha: string | null;
  headRef: string | null;
  pr: number | null;
  sha: string;
  ts: string;
};

/** The dispatch payload, nested so it stays under the event's ten top-level properties. */
export type Dispatch = {
  key: string;
  sig: string;
  ctx: DispatchContext;
};

/** The paths a change touches, as `pr-scope` publishes them. */
export type Scope = {
  files: number;
  paths: string[];
  skipTests: boolean;
};

const sha = /^[0-9a-f]{40}$/;

export function isDispatch(value: unknown): value is Dispatch {
  if (!value || typeof value !== 'object') return false;
  const { key, sig, ctx } = value as Partial<Dispatch>;
  if (typeof key !== 'string' || typeof sig !== 'string' || !ctx) return false;
  return typeof ctx.job === 'string' && typeof ctx.repo === 'string' && sha.test(ctx.sha ?? '');
}

/** A scope is trusted only when it is the shape the waiting jobs expect. */
export function isScope(value: unknown): value is Scope {
  if (!value || typeof value !== 'object') return false;
  const { paths, skipTests } = value as Partial<Scope>;
  return Array.isArray(paths) && paths.every((path) => typeof path === 'string') && typeof skipTests === 'boolean';
}
