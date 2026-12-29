import type { Env } from './env';

/**
 * One repository the relay builds. Step one of the multi-project plan: this deployment still
 * serves exactly one project — the private repository it was configured for — but every key, URL
 * and message now names the project it belongs to, so a second one is configuration rather than
 * a migration.
 */
export type Project = { id: string; repo: string };

/** `owner/name` → a project whose id is the repository name: one URL segment, no lookup needed. */
export const projectOf = (repo: string): Project => ({ id: repo.slice(repo.lastIndexOf('/') + 1), repo });

/** The id back in a project, for a value that arrived in a URL and carries no owner. */
export const projectById = (id: string): Project => ({ id, repo: id });

/** The one project this deployment serves today. A second project replaces this with a lookup. */
export const soleProject = (env: Pick<Env, 'PRIVATE_REPO'>): Project => projectOf(env.PRIVATE_REPO);

/**
 * A KV key owned by a project. The project comes first so one project's keys sort and list
 * together and two projects cannot read each other's state. Keys that belong to the deployment
 * itself (`access:keys`) stay unprefixed.
 */
export const pkey = (project: Project, ...parts: (string | number)[]) => `${project.id}:${parts.join(':')}`;

/** The board's view of a commit's job: unique across projects, where the sha alone is not. */
export const slotKey = (project: Project, sha: string, job: string) => `${project.id}:${sha}:${job}`;

/** A log key names its project, so two repositories cannot share a room or an archive. */
export const logKey = (project: Project, job: string, sha: string, now: number, id: string) => `logs/${project.id}/${job}/${sha}-${now}-${id}`;

/** What a run link is signed over: the project is part of the message, not only of the URL. */
export const runMessage = (project: Project, sha: string) => `run/${project.id}/${sha}`;

/** The run page's path. */
export const runPath = (project: Project, sha: string) => `/r/${project.id}/${sha}`;

/** One job's log path under a run. */
export const logPath = (project: Project, sha: string, job: string) => `/log/${project.id}/${sha}/${job}`;

/**
 * The run a path names: `<project>/<sha>`, or just `<sha>` for a link written before projects were
 * named — the one project that existed then.
 */
export function parseRunPath(rest: string, env: Pick<Env, 'PRIVATE_REPO'>): { project: Project; sha: string } | null {
  const parts = rest.split('/').filter(Boolean);
  const sha = parts.pop() ?? '';
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return { project: parts.length ? projectById(parts.join('/')) : soleProject(env), sha };
}

/**
 * The view of a log key the relay still has to read: `logs/<project>/<job>/<sha>-<ts>-<uuid>`.
 * Keys written before projects were named were `logs/<job>/<sha>-…` and still resolve.
 */
export function parseLogKey(key: string): { project: Project | null; job: string; sha: string } | null {
  const [root, first, second, rest] = key.split('/');
  if (root !== 'logs' || !first) return null;
  const [project, job, tail] = rest ? [projectById(first), second, rest] : [null, first, second];
  const sha = tail?.split('-')[0];
  return job && sha ? { project, job, sha } : null;
}
