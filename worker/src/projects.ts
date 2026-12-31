import { LABEL, pools, type Env, type JobSpec } from './env';
import { projectOf, type Project } from './project';
import { jobSpecs } from './jobs';

/**
 * A repository this deployment builds, and what it is allowed to use. Stored as one JSON array
 * under KV `projects` and edited with `wrangler kv key put`; the id is the repository name, taken
 * from `repo`, so the key format is the same whether the list is there or not.
 */
export type ProjectConfig = {
  /** `owner/name` of the repository. The webhook is routed by it. */
  repo: string;
  /** Base branch a pull request must target. Default `main`. */
  branch?: string;
  /** Label that forces a run on a draft PR. Default `ci:build`. */
  label?: string;
  /** Runs started per UTC day. Default `DAILY_CAP`. */
  dailyCap?: number;
  /** Pool ids this project may run on; absent means every pool. */
  pools?: string[];
  /** Its jobs; absent means the deployment's `jobs` list. */
  jobs?: JobSpec[];
};

export const PROJECTS_KEY = 'projects';

/**
 * The projects this deployment serves. The KV list is the source of truth; when it is missing or
 * unreadable only the repository the worker was configured for is served, which is what the
 * deployment did before projects were listed.
 */
export async function projectConfigs(env: Env): Promise<ProjectConfig[]> {
  const raw = await env.KV.get<unknown>(PROJECTS_KEY, 'json').catch(() => null);
  const list = Array.isArray(raw) ? (raw as ProjectConfig[]).filter((entry) => typeof entry?.repo === 'string' && entry.repo.includes('/')) : [];
  return list.length ? list : [{ repo: env.PRIVATE_REPO }];
}

/** The project a repository belongs to, or null when it is not served here. */
export async function projectFor(env: Env, repo: string): Promise<ProjectConfig | null> {
  return (await projectConfigs(env)).find((entry) => entry.repo === repo) ?? null;
}

/** The project's identity for keys and URLs; the id is the repository name. */
export const toProject = (config: ProjectConfig): Project => projectOf(config.repo);
export const projectBranch = (config: ProjectConfig) => config.branch ?? 'main';
export const projectLabel = (config: ProjectConfig) => config.label ?? LABEL;
export const projectCap = (config: ProjectConfig, env: Env) => config.dailyCap ?? Number(env.DAILY_CAP);

/** Its jobs: the project's own list when it has one, otherwise the deployment's `jobs` list. */
export async function projectJobs(env: Env, repo: string): Promise<JobSpec[]> {
  const config = await projectFor(env, repo);
  return config?.jobs?.length ? config.jobs : jobSpecs(env);
}

/**
 * The pools a job may run on. A job's own list narrows the project's and sets the order (`ordered`);
 * otherwise the weights do. A list that names none of the project's pools is ignored: a bad pool
 * config must never stop builds.
 */
export async function jobPools(env: Env, repo: string, own?: string[]): Promise<{ ids: string[]; ordered: boolean }> {
  const allowed = await projectPools(env, repo);
  const ids = pools(env).map((pool) => pool.id).filter((id) => !allowed || allowed.includes(id));
  const listed = Array.isArray(own) ? [...new Set(own)].filter((id) => ids.includes(id)) : [];
  return listed.length ? { ids: listed, ordered: true } : { ids, ordered: false };
}

/** Pool ids this project may run on; null means every pool is allowed. */
export async function projectPools(env: Env, repo: string): Promise<string[] | null> {
  const config = await projectFor(env, repo);
  return config?.pools?.length ? config.pools : null;
}
