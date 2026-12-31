import { cancel, rerun } from './actions';
import { expiredPage, readAllowed, runAllowed, verifyAccess } from './auth';
import { hmac, logSignature, timingSafeEqual, verifyGithub } from './crypto';
import { ENSURE_SECONDS, type Env, type JobSpec, type WatchdogMessage } from './env';
import { closeCheck, installToken } from './github';
import { startsRun } from './events';
import { changedFiles } from './scope';
import { planJobs } from './planning';
import { cancelClosedPr, cancellationState } from './closedPr';
import { parseRunPath, pkey, projectOf, runMessage, type Project } from './project';
import { projectBranch, projectCap, projectFor, projectJobs, projectLabel, toProject } from './projects';
import { logFeed, logList } from './logfeed';
import { runLink } from './links';
import { prune } from './prune';
import { rememberPr } from './records';
import type { RangeKey } from './reportTypes';
import { poolReport } from './rollup';
import { reconcile } from './reconcile';
import { boardCall, startJob, started, done, handleWatchdog, cancelAttempt } from './scheduling';
import { runState } from './state';
import { shellPage } from './ui/shell';
// Written by `ui:build`; wrangler bundles `.txt` as a Text module by default.
import VERSION from '../ui/dist/_/version.txt';

export { LogRoom } from './room';
export { PoolBoard } from './board';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, status: number) => new Response(body, { status });

/** A job may pin its check name, because a required-check ruleset matches the name, not the id. */
const checkName = (job: string, pinned?: string) => pinned ?? `relay / ${job}`;

/** A log key the reader may open: its own signature, or an Access session. */
async function signed(request: Request, url: URL, env: Env) {
  const key = url.pathname.replace(/^\/(?:v|a|watch)\//, '');
  if (!key) return null;
  return (await readAllowed(request, url, env, key)) ? key : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname === '/cancel-state' && request.method === 'POST') return cancellationState(request, env);
    if (url.pathname === '/webhook' && request.method === 'POST') return webhook(request, env);

    if (url.pathname.startsWith('/ingest/')) return ingest(request, url, env);
    if (url.pathname.startsWith('/put/')) return put(request, url, env);
    if (url.pathname.startsWith('/done/')) return done(request, url, env);
    if (url.pathname.startsWith('/started/')) return started(request, url, env);
    if (url.pathname.startsWith('/scope/')) return scope(request, url, env);
    if (url.pathname.startsWith('/watch/')) return watch(url, env, request);
    if (url.pathname.startsWith('/v/')) return view(url, env, request);
    if (url.pathname === '/pools') return pools(url, env, request);
    if (url.pathname === '/pools/state') return poolsState(url, env, request);
    if (url.pathname.startsWith('/r/')) return runRoute(url, env, request);
    if (url.pathname.startsWith('/rerun/') && request.method === 'POST') return rerun(url, request, env);
    if (url.pathname.startsWith('/cancel/') && request.method === 'POST') return cancel(url, request, env);
    if (url.pathname.startsWith('/reconcile/') && request.method === 'POST') {
      const target = parseRunPath(url.pathname.slice('/reconcile/'.length), env);
      const exp = Number(url.searchParams.get('exp') ?? 0);
      const signed = target && exp > Date.now() / 1000 && timingSafeEqual(await logSignature(runMessage(target.project, target.sha), exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
      if (!target || (!signed && !(await verifyAccess(request, env)))) return text('not authorized', 403);
      return json({ changes: await reconcile(env, target.sha, url.searchParams.get('apply') === 'true') });
    }
    if (url.pathname === '/prune' && request.method === 'POST') return pruned(url, env);
    if (url.pathname.startsWith('/log/')) return logRoute(url, env, request);
    if (url.pathname.startsWith('/a/')) return archive(url, env, request);

    return text('not found', 404);
  },

  /**
   * Watchdog. A run that never reports keeps its pull request pending forever, so the queue
   * message writes the failure the workflow could not.
   */
  async queue(batch: MessageBatch<WatchdogMessage>, env: Env) {
    for (const message of batch.messages) {
      const body = message.body;
      const { sha } = body;

      if (body.kind === 'closed-pr' && body.pr) {
        await cancelClosedPr(env, body.repo, body.pr, sha, body.installationId, body.closeVersion);
        if (body.tries === 0) await env.WATCHDOG.send({ ...body, tries: 1 }, { delaySeconds: 60 });
        message.ack();
        continue;
      }

      if (body.kind === 'start' && body.spec) {
        await startJob(env, body.installationId, body.spec, {
          sha,
          pr: body.pr,
          base: body.base ?? null,
          baseSha: body.baseSha ?? null,
          headRef: body.headRef ?? null,
          installationId: body.installationId,
          generation: body.generation,
        });
        message.ack();
        continue;
      }

      // The checks themselves: a push whose event was dropped leaves a red commit with no run behind
      // it, which no timeout can reach because nothing opened a check.
      if (body.kind === 'ensure') {
        const project = projectOf(body.repo);
        if ((body.pr && (await boardPr(env, project, 'pr-status', body.pr)).closed) || (!body.generation && await env.KV.get(pkey(project, 'cancel', sha, '')))) {
          message.ack();
          continue;
        }

        const missing: JobSpec[] = [];
        for (const spec of body.specs ?? await projectJobs(env, body.repo)) {
          const key = await env.KV.get(pkey(project, 'runkey', sha, spec.id));
          const attempt = key && body.generation ? await env.KV.get(`attempt:${key}`) : null;
          if (!key || (body.generation && (!attempt || JSON.parse(attempt).generation !== body.generation))) missing.push(spec);
        }

        if (missing.length) {
          await Promise.all(
            missing.map((spec) =>
              startJob(env, body.installationId, spec, {
                sha,
                pr: body.pr,
                base: body.base ?? null,
                baseSha: body.baseSha ?? null,
                headRef: body.headRef ?? null,
                installationId: body.installationId,
                generation: body.generation,
              }),
            ),
          );
        }
        message.ack();
        continue;
      }

      await handleWatchdog(env, body);
      message.ack();
    }
  },
};

const boardPr = (env: Env, project: Project, action: string, pr: number, version?: string) =>
  boardCall(env, action, '', { pr: String(pr), project: project.id, ...(version ? { version } : {}) });

const empty = () => new Response(null, { status: 204 });

async function webhook(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (!(await verifyGithub(raw, request.headers.get('x-hub-signature-256'), env.GH_WEBHOOK_SECRET))) {
    return text('bad signature', 401);
  }

  const event = request.headers.get('x-github-event');
  const body = JSON.parse(raw) as Record<string, any>;
  if (event !== 'pull_request') return empty();
  const config = await projectFor(env, body.repository?.full_name ?? '');
  if (!config) return empty();
  const project = toProject(config);
  const label = projectLabel(config);
  const pr = body.pull_request;
  if (!pr || pr.base?.ref !== projectBranch(config) || (!startsRun(event, body, { repo: project.repo, branch: projectBranch(config), label }) && body.action !== 'closed')) return empty();
  const pullToken = await installToken(env, project.repo, { pull_requests: 'read' }, body.installation?.id);
  const observation = await boardPr(env, project, 'pr-observe', pr.number);
  const lookup = await fetch(`https://api.github.com/repos/${project.repo}/pulls/${pr.number}`, {
    headers: { authorization: `Bearer ${pullToken}`, 'user-agent': 'lobehub-cloud-relay', accept: 'application/vnd.github+json' },
  });
  if (!lookup.ok) throw new Error(`PR state lookup failed (${lookup.status})`);
  const current = await lookup.json() as { state: string; updated_at: string; changed_files: number; head: { sha: string } };
  const version = String(observation.version);
  if (current.state === 'closed') {
    await boardPr(env, project, 'pr-close', pr.number, version);
    await env.WATCHDOG.send({ kind: 'closed-pr', closeVersion: observation.version, job: '', repo: project.repo, sha: current.head.sha, pr: pr.number, key: '', tries: 0, installationId: body.installation?.id });
    return text('', 202);
  }
  // Ignore stale close/push deliveries; current GitHub state decides which generation may run.
  if (body.action === 'closed' || current.head.sha !== pr.head.sha) return empty();
  await boardPr(env, project, 'pr-open', pr.number, version);

  const sha: string = pr.head.sha;

  // One counter per day, and one count per commit: GitHub redelivers the same event (opened, then
  // synchronize within seconds) and a redelivery must not spend the budget twice.
  const day = new Date().toISOString().slice(0, 10);
  const seen = pkey(project, 'quota_seen', sha);
  if (!(await env.KV.get(seen))) {
    const used = Number((await env.KV.get(pkey(project, 'quota', day))) ?? 0);
    if (used >= projectCap(config, env)) return text('daily cap reached', 429);
    await env.KV.put(pkey(project, 'quota', day), String(used + 1), { expirationTtl: 172_800 });
    await env.KV.put(seen, '1', { expirationTtl: 172_800 });
  }

  // A push to the same PR supersedes the previous commit. Its checks are closed here, so the
  // watchdog never has to call a cancelled job stuck.
  const previous = await env.KV.get(pkey(project, 'head', pr.number));
  if (previous && previous !== pr.head.sha) {
    const specs = await projectJobs(env, project.repo);
    await cancelStale(env, body.installation?.id, specs, body.repository.full_name, previous);
  }
  await env.KV.put(pkey(project, 'head', pr.number), pr.head.sha, { expirationTtl: 7 * 86_400 });
  await rememberPr(env, pr.number, { title: pr.title, headRef: pr.head?.ref, author: pr.user?.login });

  const generation = ['reopened', 'labeled'].includes(body.action) ? `${body.action}:${request.headers.get('x-github-delivery') ?? pr.updated_at ?? current.updated_at}` : undefined;
  const number: number = pr.number;
  const base: string = pr.base.ref;
  if (body.installation?.id) await env.KV.put(pkey(project, 'installation'), String(body.installation.id));
  const files = body.action === 'labeled' && body.label?.name === label ? null : await changedFiles(project.repo, number, pullToken, current.changed_files);
  const specs = await planJobs(env, await projectJobs(env, project.repo), sha, files, body.installation?.id);

  await Promise.all(
    // One message per job, the dispatch happening in the consumer: eight jobs inside this one request
    // run through the subrequest budget, and the tail of them silently loses its checks.
    specs.map((spec) =>
      env.WATCHDOG.send({
        job: spec.id,
        kind: 'start',
        generation,
        spec,
        repo: spec.repo,
        key: '',
        pr: number,
        sha,
        tries: 0,
        base,
        baseSha: pr.base?.sha ?? null,
        headRef: pr.head?.ref ?? null,
        installationId: body.installation?.id,
      }),
    ),
  );

  // An empty push can land without a usable `pull_request` event at all, and then no check exists to
  // time out. Three minutes later, anything still missing is opened here.
  await env.WATCHDOG.send(
    { kind: 'ensure', specs, generation, job: '', repo: body.repository.full_name, key: '', pr: number, sha, tries: 0, base, baseSha: pr.base?.sha ?? null, headRef: pr.head?.ref ?? null, installationId: body.installation?.id },
    { delaySeconds: ENSURE_SECONDS },
  );

  return text('', 202);
}

/**
 * Closes what the previous commit left open. GitHub cancels the runs themselves (the workflow's
 * concurrency group); this is the half GitHub cannot do, because it does not know our checks.
 */
async function cancelStale(env: Env, installationId: number | undefined, specs: JobSpec[], repo: string, sha: string) {
  const checks = await installToken(env, repo, { checks: 'write' }, installationId);
  const project = projectOf(repo);

  for (const spec of specs) {
    const job = spec.id;
    const key = await env.KV.get(pkey(project, 'runkey', sha, job));
    if (key && (await cancelAttempt(env, key))) continue;
    if (await env.KV.get(pkey(project, 'done', sha, job))) continue;
    await env.KV.put(pkey(project, 'cancel', sha, job), '1', { expirationTtl: 86_400 });
    await closeCheck(env, checks, spec.repo, sha, checkName(job, spec.name), {
      conclusion: 'cancelled',
      title: `${job} cancelled`,
      summary: 'A newer commit arrived on this pull request.',
    }, key ?? undefined);

    // Releases the ring and the subscriber count; nothing else will call `/done` now.
    if (key) await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/done`, { method: 'POST' });
  }
}

async function ingest(request: Request, url: URL, env: Env): Promise<Response> {
  const key = url.pathname.slice('/ingest/'.length);
  const expected = await hmac(key, env.RELAY_SECRET);
  if (!timingSafeEqual(expected, request.headers.get('x-ingest-sig') ?? '')) return text('bad signature', 403);

  // Forwarded as-is: rebuilding the Request drops the URL's `from` and can break the upgrade.
  return env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(request);
}

/** Archive upload through the worker, so the workflow holds no R2 credential. */
async function put(request: Request, url: URL, env: Env): Promise<Response> {
  const key = url.pathname.slice('/put/'.length);
  if (!timingSafeEqual(await hmac(key, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) {
    return text('bad signature', 403);
  }
  await env.LOGS.put(key, request.body, {
    httpMetadata: {
      contentType: url.searchParams.get('type') ?? 'application/gzip',
      contentEncoding: 'gzip',
    },
  });
  return json({ key });
}

const marker = (key: string) => {
  const [, job, rest] = key.split('/');
  return { job, sha: (rest ?? '').split('-')[0] };
};

/**
 * Cross-job scratch: `pr-gates` writes what the later jobs need to decide, they read it. GitHub
 * job outputs do not survive into another run, and the log is not structured enough to parse.
 */
async function scope(request: Request, url: URL, env: Env): Promise<Response> {
  const sha = url.pathname.slice('/scope/'.length);
  if (!timingSafeEqual(await hmac(sha, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) {
    return text('bad signature', 403);
  }
  // Sha-keyed, not project-keyed: the dispatch workflow and `.ci` scripts both call `/scope/$SHA`.
  // Changing that contract is a coordinated deploy, so it is left for the step that adds a project.
  const object = `scopes/${sha}.json`;

  if (request.method === 'GET') {
    const body = await env.LOGS.get(object);
    return body ? new Response(body.body, { headers: { 'content-type': 'application/json' } }) : text('no scope', 404);
  }

  const value = JSON.stringify(await request.json());
  await env.LOGS.put(object, value, { httpMetadata: { contentType: 'application/json' } });
  return text('ok', 200);
}

async function watch(url: URL, env: Env, request: Request): Promise<Response> {
  const key = await signed(request, url, env);
  if (!key) return text('bad signature or expired', 403);

  // Forwarded as-is: rebuilding the Request drops the URL's `from` and can break the upgrade.
  return env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(request);
}

async function view(url: URL, env: Env, request: Request): Promise<Response> {
  const key = await signed(request, url, env);
  if (!key) return expiredPage();
  const target = await runLink(key, env.RELAY_SECRET);
  return target ? Response.redirect(new URL(target, url).toString(), 302) : text('not a job log', 404);
}

/**
 * `/r/<project>/<sha>` and `/r/<project>/<sha>/state`, plus the one-segment `/r/<sha>` links written
 * before projects were named. One page shows every job of that commit.
 */
async function runRoute(url: URL, env: Env, request: Request): Promise<Response> {
  const rest = url.pathname.slice('/r/'.length);
  const stateful = rest.endsWith('/state');
  const target = parseRunPath(stateful ? rest.slice(0, -'/state'.length) : rest, env);
  if (stateful) {
    if (!target || !(await runAllowed(request, url, env, target.project, target.sha))) return text('bad signature or expired', 403);
    return new Response(JSON.stringify(await runState(target.project, target.sha, env)), {
      headers: { 'cache-control': 'no-store', 'content-type': 'application/json', 'x-robots-tag': 'noindex' },
    });
  }
  if (!target || !(await runAllowed(request, url, env, target.project, target.sha))) return expiredPage();
  return shellPage({ page: 'run', project: target.project.id, sha: target.sha, search: url.search, repo: env.PRIVATE_REPO }, VERSION.trim());
}

/** The pool report is for people behind Access only; no signed link reaches it. */
async function pools(url: URL, env: Env, request: Request): Promise<Response> {
  if (!(await verifyAccess(request, env))) return text('需要 Cloudflare Access 登录', 403);
  return shellPage({ page: 'pools', search: url.search, repo: env.PRIVATE_REPO }, VERSION.trim());
}

const RANGES: RangeKey[] = ['24h', '7d', '30d'];

async function poolsState(url: URL, env: Env, request: Request): Promise<Response> {
  if (!(await verifyAccess(request, env))) return text('需要 Cloudflare Access 登录', 403);
  const range = RANGES.find((key) => key === url.searchParams.get('range')) ?? '7d';
  return new Response(JSON.stringify(await poolReport(env, range)), {
    headers: { 'cache-control': 'no-store', 'content-type': 'application/json', 'x-robots-tag': 'noindex' },
  });
}

async function logRoute(url: URL, env: Env, request: Request): Promise<Response> {
  // `/log/<project>/<sha>[/<job>]` reuses the run signature: same link, one path deeper. A path
  // written before projects were named is `/log/<sha>[/<job>]` and names the one project.
  const parts = url.pathname.slice('/log/'.length).split('/').filter(Boolean);
  const legacy = parts.length <= 2 && /^[0-9a-f]{7,40}$/i.test(parts[0] ?? '');
  const job = legacy ? parts[1] : parts[2];
  const target = parseRunPath(legacy ? parts[0] : (parts.slice(0, 2).join('/')), env);
  if (!target || !(await runAllowed(request, url, env, target.project, target.sha))) return text('bad signature or expired', 403);

  const signed = url.search.replace(/^\?/, '');
  if (job) return logFeed(target.project, target.sha, job, Number(url.searchParams.get('tail')) || null, env);
  return logList(target.project, target.sha, signed, env);
}

async function pruned(url: URL, env: Env): Promise<Response> {
  const day = url.searchParams.get('day') ?? '';
  const ok = day && timingSafeEqual(await hmac(`prune.${day}`, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
  if (!ok) return text('bad signature', 403);
  return prune(env);
}

async function archive(url: URL, env: Env, request: Request): Promise<Response> {
  const key = await signed(request, url, env);
  if (!key) return text('bad signature or expired', 410);

  const object = await env.LOGS.get(key);
  if (!object) return text('gone', 404);

  return new Response(object.body, {
    headers: {
      'cache-control': 'private, max-age=3600',
      'content-type': 'application/gzip',
      'x-robots-tag': 'noindex',
      'content-disposition': `attachment; filename="${key.startsWith('builds/') ? `dist-${key.split('/')[1].slice(0, 8)}.tgz` : `${key.split('/').pop()}.log.gz`}"`,
    },
  });
}
