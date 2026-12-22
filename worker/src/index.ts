import { dispatchSignature, hmac, logSignature, timingSafeEqual, verifyGithub } from './crypto';
import { DEFAULT_JOBS, JOBS_KEY, LABEL, WATCHDOG_RETRY_SECONDS, WATCHDOG_SECONDS, WATCHDOG_TRIES, type Env, type JobSpec, type WatchdogMessage } from './env';
import { addLabel, closeCheck, createCheck, dispatch, installToken } from './github';
import { jobSpecs } from './jobs';
import { logFeed, logList } from './logfeed';
import { prune } from './prune';
import { runView } from './run';
import { viewer } from './viewer';

export { LogRoom } from './room';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, status: number) => new Response(body, { status });

/** A job may pin its check name, because a required-check ruleset matches the name, not the id. */
const checkName = (job: string, pinned?: string) => pinned ?? `relay / ${job}`;

/** Signature check shared by ingest, viewer and archive. */
async function signed(url: URL, env: Env) {
  const key = url.pathname.replace(/^\/(?:v|a|watch)\//, '');
  const exp = Number(url.searchParams.get('exp') ?? 0);
  if (!key) return null;
  if (exp && Date.now() / 1000 > exp) return null;
  return timingSafeEqual(await logSignature(key, exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '') ? key : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') return json({ ok: true });
    if (url.pathname === '/webhook' && request.method === 'POST') return webhook(request, env);

    if (url.pathname.startsWith('/ingest/')) return ingest(request, url, env);
    if (url.pathname.startsWith('/put/')) return put(request, url, env);
    if (url.pathname.startsWith('/done/')) return done(request, url, env);
    if (url.pathname.startsWith('/started/')) return started(request, url, env);
    if (url.pathname.startsWith('/scope/')) return scope(request, url, env);
    if (url.pathname.startsWith('/watch/')) return watch(url, env, request);
    if (url.pathname.startsWith('/v/')) return view(url, env);
    if (url.pathname.startsWith('/r/')) return run(url, env);
    if (url.pathname.startsWith('/rerun/') && request.method === 'POST') return rerun(url, env);
    if (url.pathname === '/prune' && request.method === 'POST') return pruned(url, env);
    if (url.pathname.startsWith('/log/')) return logRoute(url, env);
    if (url.pathname.startsWith('/a/')) return archive(url, env);

    return text('not found', 404);
  },

  /**
   * Watchdog. A run that never reports keeps its pull request pending forever, so the queue
   * message writes the failure the workflow could not.
   */
  async queue(batch: MessageBatch<WatchdogMessage>, env: Env) {
    for (const message of batch.messages) {
      const body = message.body;
      const { job, pr, sha } = body;

      if (await env.KV.get(`done:${sha}:${job}`)) {
        message.ack();
        continue;
      }

      // Superseded by a newer commit: the check is already closed as cancelled.
      if (await env.KV.get(`cancel:${sha}:${job}`)) {
        message.ack();
        continue;
      }

      // A queued runner is not a stuck one, and an org can queue for a long time, so the first
      // deadline only starts a countdown instead of reporting. Both states are named separately
      // because they are fixed differently: one by freeing runners, the other by reading logs.
      if (body.tries < WATCHDOG_TRIES) {
        await env.WATCHDOG.send({ ...body, tries: body.tries + 1 }, { delaySeconds: WATCHDOG_RETRY_SECONDS });
        message.ack();
        continue;
      }

      const ranAtAll = await env.KV.get(`started:${sha}:${job}`);
      const token = await installToken(env, body.repo, { checks: 'write' });
      await closeCheck(env, token, body.repo, sha, checkName(job, body.name), {
        conclusion: 'failure' as const,
        title: `${job} timed out`,
        summary: [
          ranAtAll
            ? 'The run started but never reached its reporting step.'
            : 'No runner picked the job up at all — the queue is the thing to look at.',
          `Waited ${(WATCHDOG_SECONDS + WATCHDOG_TRIES * WATCHDOG_RETRY_SECONDS) / 60} minutes.`,
          pr ? `PR #${pr} can be merged past this once investigated.` : '',
        ]
          .filter(Boolean)
          .join(' '),
        },
        body.key,
      );
      message.ack();
    }
  },
};

const empty = () => new Response(null, { status: 204 });

async function webhook(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (!(await verifyGithub(raw, request.headers.get('x-hub-signature-256'), env.GH_WEBHOOK_SECRET))) {
    return text('bad signature', 401);
  }

  const event = request.headers.get('x-github-event');
  if (event !== 'pull_request' && event !== 'push') return empty();

  const body = JSON.parse(raw) as Record<string, any>;
  if (body.repository?.full_name !== env.PRIVATE_REPO) return empty();

  const pr = body.pull_request;
  if (pr) {
    if (!['opened', 'synchronize', 'reopened', 'ready_for_review', 'labeled', 'unlabeled'].includes(body.action)) {
      return empty();
    }
    if (pr.base?.ref !== 'main') return empty();

    // The label is a "run it now" switch, not an approval: nothing here is untrusted on a
    // private repository. Drafts are the only thing held back, until they are marked ready.
    const forced = body.action === 'labeled' && body.label?.name === LABEL;
    if (body.action === 'unlabeled') return empty();
    if (pr.draft && !forced) return empty();

    // Best effort: the label is also the marker a later event reads. A missing permission only
    // costs that marker, never the run.
    if (!(pr.labels ?? []).some((label: { name: string }) => label.name === LABEL)) {
      try {
        await addLabel(env, await installToken(env, env.PRIVATE_REPO, { issues: 'write' }, body.installation?.id), pr.number, LABEL);
      } catch {
        /* advisory only */
      }
    }
  } else if (body.ref !== 'refs/heads/main') {
    return empty();
  }

  // One counter per day: the shape of an abusive account is a lot of runs, not deep ones.
  const day = new Date().toISOString().slice(0, 10);
  const used = Number((await env.KV.get(`quota:${day}`)) ?? 0);
  if (used >= Number(env.DAILY_CAP)) return text('daily cap reached', 429);
  await env.KV.put(`quota:${day}`, String(used + 1), { expirationTtl: 172_800 });

  // A push to the same PR supersedes the previous commit. Its checks are closed here, so the
  // watchdog never has to call a cancelled job stuck.
  if (pr) {
    const previous = await env.KV.get(`head:${pr.number}`);
    if (previous && previous !== pr.head.sha) {
      const specs = await jobSpecs(env);
      await cancelStale(env, body.installation?.id, specs, body.repository.full_name, previous);
    }
    await env.KV.put(`head:${pr.number}`, pr.head.sha, { expirationTtl: 7 * 86_400 });
  }

  const sha: string = pr?.head.sha ?? body.after;
  const number: number | null = pr?.number ?? null;
  const base: string | null = pr?.base?.ref ?? null;
  const token = await installToken(env, env.MIRROR_REPO, { contents: 'write' }, body.installation?.id);

  if (body.installation?.id) await env.KV.put('installation', String(body.installation.id));
  const specs = await jobSpecs(env);

  await Promise.all(
    specs.map((spec) => startJob(env, body.installation?.id, token, spec, { sha, pr: number, base, baseSha: pr?.base?.sha ?? null, headRef: pr?.head?.ref ?? null })),
  );

  return text('', 202);
}

/**
 * Closes what the previous commit left open. GitHub cancels the runs themselves (the workflow's
 * concurrency group); this is the half GitHub cannot do, because it does not know our checks.
 */
async function cancelStale(env: Env, installationId: number | undefined, specs: JobSpec[], repo: string, sha: string) {
  const checks = await installToken(env, repo, { checks: 'write' }, installationId);

  for (const spec of specs) {
    const job = spec.id;
    if (await env.KV.get(`done:${sha}:${job}`)) continue;

    const key = await env.KV.get(`runkey:${sha}:${job}`);
    await env.KV.put(`cancel:${sha}:${job}`, '1', { expirationTtl: 86_400 });
    await closeCheck(env, checks, spec.repo, sha, checkName(job, spec.name), {
      conclusion: 'cancelled',
      title: `${job} cancelled`,
      summary: 'A newer commit arrived on this pull request.',
    }, key ?? undefined);

    // Releases the ring and the subscriber count; nothing else will call `/done` now.
    if (key) await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/done`, { method: 'POST' });
  }
}

type Run = { sha: string; pr: number | null; base: string | null; baseSha: string | null; headRef: string | null };

/**
 * Opens the check, records the panel key and dispatches one job. Shared by a new run and a rerun,
 * so a retried stage gets the same check name, key shape and watchdog as the first attempt.
 */
async function startJob(env: Env, installationId: number | undefined, token: string, spec: JobSpec, run: Run): Promise<void> {
  const job = spec.id;
  const checks = await installToken(env, spec.repo, { checks: 'write' }, installationId);
  const ts = String(Date.now());
  const key = `logs/${job}/${run.sha}-${ts}-${crypto.randomUUID()}`;

  // The check exists before the run does, so its details link works while the log is still being
  // written; the run page needs the key before anything is written, so it lives in KV for the run.
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const detailsUrl = `${env.VIEWER_BASE}/r/${run.sha}?exp=${exp}&sig=${await logSignature(`run/${run.sha}`, exp, env.RELAY_SECRET)}`;
  await createCheck(env, checks, spec.repo, run.sha, checkName(job, spec.name), {
    detailsUrl,
    status: 'in_progress',
    summary: `\`${run.sha}\`${run.pr ? ` · #${run.pr}` : ''}\n\nlog: ${env.VIEWER_BASE}/log/${run.sha}/${job}?exp=${exp}&sig=${await logSignature(`run/${run.sha}`, exp, env.RELAY_SECRET)}`,
    title: 'running',
  });
  await env.KV.put(`runkey:${run.sha}:${job}`, key, { expirationTtl: 7 * 86_400 });
  await env.KV.put(`result:${run.sha}:${job}`, 'running', { expirationTtl: 7 * 86_400 });

  // One nested object: `client_payload` accepts at most ten top-level properties.
  const payload = {
    key,
    sig: await dispatchSignature(spec.repo, run.sha, job, ts, env.RELAY_SECRET),
    ctx: {
      job,
      repo: spec.repo,
      script: spec.script ?? job,
      name: spec.name ?? '',
      args: spec.args ?? '',
      base: run.base,
      baseSha: run.baseSha,
      headRef: run.headRef,
      pr: run.pr,
      sha: run.sha,
      ts,
    },
  };

  try {
    await dispatch(env, token, payload);
  } catch (error) {
    await closeCheck(env, checks, spec.repo, run.sha, checkName(job, spec.name), {
      conclusion: 'failure',
      title: `${job} could not be dispatched`,
      summary: `${error instanceof Error ? error.message : error}\n\nNothing ran, so this is the relay or the API, not the change.`,
    }, key);
    await env.KV.put(`result:${run.sha}:${job}`, 'dispatch-failed', { expirationTtl: 7 * 86_400 });
    return;
  }

  await env.WATCHDOG.send(
    { job, name: spec.name, repo: spec.repo, key, pr: run.pr, sha: run.sha, tries: 0 },
    { delaySeconds: spec.timeout ?? WATCHDOG_SECONDS },
  );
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
 * The workflow calls this from its first step. A queued runner reports nothing, so a missing
 * marker is how the watchdog tells "still waiting for a runner" from "started and stalled".
 */
async function started(request: Request, url: URL, env: Env): Promise<Response> {
  const key = url.pathname.slice('/started/'.length);
  if (!timingSafeEqual(await hmac(key, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) {
    return text('bad signature', 403);
  }
  const { job, sha } = marker(key);
  await env.KV.put(`started:${sha}:${job}`, '1', { expirationTtl: 86_400 });
  return text('ok', 200);
}

/**
 * Cross-job scratch: `pr-scope` writes what the later jobs need to decide, they read it. GitHub
 * job outputs do not survive into another run, and the log is not structured enough to parse.
 */
async function scope(request: Request, url: URL, env: Env): Promise<Response> {
  const sha = url.pathname.slice('/scope/'.length);
  if (!timingSafeEqual(await hmac(sha, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) {
    return text('bad signature', 403);
  }
  const object = `scopes/${sha}.json`;

  if (request.method === 'GET') {
    const body = await env.LOGS.get(object);
    return body ? new Response(body.body, { headers: { 'content-type': 'application/json' } }) : text('no scope', 404);
  }

  const value = JSON.stringify(await request.json());
  await env.LOGS.put(object, value, { httpMetadata: { contentType: 'application/json' } });
  return text('ok', 200);
}

/** The workflow calls this once the log is archived; the room then drops its ring. */
async function done(request: Request, url: URL, env: Env): Promise<Response> {
  const key = url.pathname.slice('/done/'.length);
  if (!timingSafeEqual(await hmac(key, env.RELAY_SECRET), request.headers.get('x-ingest-sig') ?? '')) {
    return text('bad signature', 403);
  }
  // The marker the watchdog reads, and the conclusion the run page sorts and colours by.
  // Key is `logs/<job>/<sha>-<ts>-<uuid>`.
  const { job, sha } = marker(key);
  if (job && sha) {
    await env.KV.put(`done:${sha}:${job}`, '1', { expirationTtl: 86_400 });
    await env.KV.put(`result:${sha}:${job}`, url.searchParams.get('result') ?? 'unknown', { expirationTtl: 7 * 86_400 });
  }

  return env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(new Request(`https://room/${key}/done`, { method: 'POST' }));
}

async function watch(url: URL, env: Env, request: Request): Promise<Response> {
  const key = await signed(url, env);
  if (!key) return text('bad signature or expired', 403);

  // Forwarded as-is: rebuilding the Request drops the URL's `from` and can break the upgrade.
  return env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(request);
}

async function view(url: URL, env: Env): Promise<Response> {
  const key = await signed(url, env);
  if (!key) return text('bad signature or expired', 410);
  return viewer(key, url.search);
}

async function run(url: URL, env: Env): Promise<Response> {
  // `/r/<sha>` rather than a log key: one page shows every job of that commit.
  const sha = url.pathname.slice(3);
  const exp = Number(url.searchParams.get('exp') ?? 0);
  const ok = await timingSafeEqual(await logSignature(`run/${sha}`, exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
  if (!sha || !ok) return text('bad signature or expired', 410);
  if (exp && Date.now() / 1000 > exp) return text('bad signature or expired', 410);
  return runView(sha, url.search, env);
}

/**
 * Reruns a commit's jobs: `mode=failed` only the ones that concluded failure, otherwise all.
 * Old archives stay; the run page shows the newest attempt per job.
 */
async function rerun(url: URL, env: Env): Promise<Response> {
  const sha = url.pathname.slice('/rerun/'.length);
  const exp = Number(url.searchParams.get('exp') ?? 0);
  const sig = url.searchParams.get('sig') ?? '';
  const ok = sha && (!exp || Date.now() / 1000 <= exp) &&
    timingSafeEqual(await logSignature(`run/${sha}`, exp, env.RELAY_SECRET), sig);
  if (!ok) return text('bad signature or expired', 403);

  const failed = url.searchParams.get('mode') === 'failed';
  const installation = Number((await env.KV.get('installation')) ?? 0);
  if (!installation) return text('no installation record; push once to record it', 409);

  const targets: JobSpec[] = [];
  for (const spec of await jobSpecs(env)) {
    if (failed && (await env.KV.get(`result:${sha}:${spec.id}`)) !== 'failure') continue;
    targets.push(spec);
  }
  if (!targets.length) return json({ started: 0 });

  const token = await installToken(env, env.MIRROR_REPO, { contents: 'write' }, installation);
  await Promise.all(
    targets.map((spec) => startJob(env, installation, token, spec, { sha, pr: null, base: null, baseSha: null, headRef: null })),
  );

  return json({ started: targets.length });
}

async function logRoute(url: URL, env: Env): Promise<Response> {
  // `/log/<sha>` and `/log/<sha>/<job>` reuse the run signature: same link, one path deeper.
  const [, , sha, job] = url.pathname.split('/');
  const exp = Number(url.searchParams.get('exp') ?? 0);
  const ok = sha && exp && Date.now() / 1000 <= exp &&
    timingSafeEqual(await logSignature(`run/${sha}`, exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
  if (!ok) return text('bad signature or expired', 403);

  const signed = url.search.replace(/^\?/, '');
  if (job) return logFeed(sha, job, Number(url.searchParams.get('tail')) || null, env);
  return logList(sha, signed, env);
}

async function pruned(url: URL, env: Env): Promise<Response> {
  const day = url.searchParams.get('day') ?? '';
  const ok = day && timingSafeEqual(await hmac(`prune.${day}`, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
  if (!ok) return text('bad signature', 403);
  return prune(env);
}

async function archive(url: URL, env: Env): Promise<Response> {
  const key = await signed(url, env);
  if (!key) return text('bad signature or expired', 410);

  const object = await env.LOGS.get(key);
  if (!object) return text('gone', 404);

  return new Response(object.body, {
    headers: {
      'cache-control': 'private, max-age=3600',
      'content-type': 'application/gzip',
      'x-robots-tag': 'noindex',
      'content-disposition': `attachment; filename="${key.split('/').pop()}.log.gz"`,
    },
  });
}
