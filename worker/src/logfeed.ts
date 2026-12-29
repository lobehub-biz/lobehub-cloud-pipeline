import type { Env } from './env';
import { logPath, pkey, type Project } from './project';
import { projectJobs } from './projects';

const PLAIN = 'text/plain; charset=utf-8';

/**
 * Nothing yet is a real state: the job sits in a runner queue and writes nothing until it is taken.
 * An empty body is an empty page in a browser, which reads as broken.
 */
const QUEUED = 'The job has not written any output yet — it is still queued. Reload in a moment.\n';

/**
 * The machine view of a run: what an agent reads instead of the Access-walled page.
 *
 * `/log/<project>/<sha>` lists the jobs with their signed text URLs, `/log/<project>/<sha>/<job>`
 * returns one log.
 * Both live on the relay host, which Access does not cover, so a plain `curl` works.
 */
export async function logList(project: Project, sha: string, signed: string, env: Env): Promise<Response> {
  const jobs: { id: string; name: string; state: string; url: string }[] = [];

  for (const spec of await projectJobs(env, project.repo)) {
    const key = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
    const state = (await env.KV.get(pkey(project, 'result', sha, spec.id))) ?? 'pending';
    jobs.push({
      id: spec.id,
      name: spec.name ?? spec.id,
      state,
      url: key ? `${logPath(project, sha, spec.id)}?${signed}` : '',
    });
  }

  return Response.json({ sha, jobs }, { headers: { 'x-robots-tag': 'noindex' } });
}

export async function logFeed(project: Project, sha: string, job: string, tail: number | null, env: Env): Promise<Response> {
  const key = await env.KV.get(pkey(project, 'runkey', sha, job));
  if (!key) return new Response('no such job in this run\n', { status: 404 });

  const object = await env.LOGS.get(key);
  // Still running: the archive is only written on `/done`, so the live ring is the source. The ring
  // keeps the last 512 KB; `x-ring-start` says how much of the log came before it.
  if (!object) {
    const live = await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/since?from=0`);
    const body = await live.text();
    const raw = await env.KV.get(`attempt:${key}`);
    const attempt = raw ? (JSON.parse(raw) as { finishedAt?: number; result?: string; summary?: string }) : null;
    const empty = attempt?.finishedAt
      ? `No output was recorded for this attempt (${attempt.result ?? 'finished'}).${attempt.summary ? ` ${attempt.summary}` : ''}\n`
      : QUEUED;
    return new Response(body || empty, {
      headers: { 'cache-control': 'no-store', 'content-type': PLAIN, 'x-robots-tag': 'noindex', 'x-ring-start': live.headers.get('x-ring-start') ?? '0' },
    });
  }

  // Stored gzip with a content-encoding; a run still in flight may hold a plain prefix.
  let body = await new Response(object.body.pipeThrough(new DecompressionStream('gzip'))).text().catch(async () => {
    const again = await env.LOGS.get(key);
    return again ? new Response(again.body).text() : '';
  });

  // A tail drops the head of the log; the offset keeps line numbers comparable with the whole log.
  let offset = 0;
  if (tail && tail > 0) {
    const lines = body.split('\n');
    const ended = lines.at(-1) === '';
    if (ended) lines.pop();
    offset = Math.max(0, lines.length - tail);
    body = lines.slice(offset).join('\n') + (ended ? '\n' : '');
  }

  return new Response(body || QUEUED, {
    headers: { 'cache-control': 'private, max-age=30', 'content-type': PLAIN, 'x-robots-tag': 'noindex', 'x-line-offset': String(offset) },
  });
}
