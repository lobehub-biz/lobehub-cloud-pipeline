import { dispatchSignature, hmac, logSignature, timingSafeEqual, verifyGithub } from './crypto';
import { DEFAULT_JOBS, JOBS_KEY, LABEL, pools, ENSURE_SECONDS, PROBE_SECONDS, WATCHDOG_RETRY_SECONDS, WATCHDOG_SECONDS, WATCHDOG_TRIES, type Env, type JobSpec, type Pool, type WatchdogMessage } from './env';
import { addLabel, closeCheck, createCheckRetrying as createCheck, dispatch, installToken, pullFor, updateSummary } from './github';
import { startsRun } from './events';
import { jobSpecs } from './jobs';
import { logFeed, logList } from './logfeed';
import { prune } from './prune';
import { runView } from './run';
import { viewer } from './viewer';

export { LogRoom } from './room';
export { PoolBoard } from './board';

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
    if (url.pathname.startsWith('/rerun/') && request.method === 'POST') return rerun(url, request, env);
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

      if (body.kind === 'start' && body.spec) {
        await startJob(env, body.installationId, body.spec, {
          sha,
          pr: body.pr,
          base: body.base ?? null,
          baseSha: body.baseSha ?? null,
          headRef: body.headRef ?? null,
          installationId: body.installationId,
        });
        message.ack();
        continue;
      }

      // The checks themselves: a push whose event was dropped leaves a red commit with no run behind
      // it, which no timeout can reach because nothing opened a check.
      if (body.kind === 'ensure') {
        if (await env.KV.get(`cancel:${sha}:`)) {
          message.ack();
          continue;
        }

        const missing: JobSpec[] = [];
        for (const spec of await jobSpecs(env)) {
          if (!(await env.KV.get(`runkey:${sha}:${spec.id}`))) missing.push(spec);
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
              }),
            ),
          );
        }
        message.ack();
        continue;
      }

      // Nothing took the job in a minute: move it to a pool that has not been tried yet. A run that
      // did start is left alone, the queue is not the problem then.
      if (body.kind === 'probe') {
        if (await env.KV.get(`started:${sha}:${job}`)) {
          message.ack();
          continue;
        }

        const tried = body.tried ?? [];
        const previous = body.pool;
        // With a single pool there is nothing to move to, so the pool itself is tried again: a
        // dispatch can be dropped without the pool being at fault. Two attempts, then the timeout.
        const ranked = (await take(env, sha, job)).pools.map((id) => pools(env).find((pool) => pool.id === id)!);
        const next = tried.length < 2 ? (ranked.find((pool) => !tried.includes(pool.id)) ?? ranked[0]) : undefined;
        if (next) {
          try {
            await redispatch(env, body, next, tried);
            if (previous) await safe(() => unmarkLive(env, previous, sha, job));
          } catch {
            /* the timeout message still owns the failure */
          }
        }
        message.ack();
        continue;
      }

      // Before calling it dead, try once more. Kicking off a countdown here already happened for the
      // first attempt, so a retry costs a dispatch and can still turn a run that never reached the
      // workflow into a green one — the state every timeout so far was in.
      const attempt = body.tried ?? [];
      const from = body.pool;
      if (attempt.length < 2) {
        const ranked = (await take(env, sha, job)).pools.map((id) => pools(env).find((pool) => pool.id === id)!);
        const next = ranked.find((pool) => !attempt.includes(pool.id)) ?? ranked[0];

        if (next) {
          try {
            await redispatch(env, body, next, attempt);
            if (from) await safe(() => unmarkLive(env, from, sha, job));
            message.ack();
            continue;
          } catch {
            /* fall through to the dead branch */
          }
        }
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
          pr ? `PR #${pr} can be retried from the run page, or merged past once investigated.` : '',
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
  const body = JSON.parse(raw) as Record<string, any>;
  if (!startsRun(event, body, env.PRIVATE_REPO)) return empty();

  const pr = body.pull_request;

  // Best effort: the label is also the marker a later event reads. A missing permission only
  // costs that marker, never the run.
  if (!(pr.labels ?? []).some((label: { name: string }) => label.name === LABEL)) {
    try {
      await addLabel(env, await installToken(env, env.PRIVATE_REPO, { issues: 'write' }, body.installation?.id), pr.number, LABEL);
    } catch {
      /* advisory only */
    }
  }

  const sha: string = pr.head.sha;

  // One counter per day, and one count per commit: GitHub redelivers the same event (opened, then
  // synchronize within seconds) and a redelivery must not spend the budget twice.
  const day = new Date().toISOString().slice(0, 10);
  const seen = `quota_seen:${sha}`;
  if (!(await env.KV.get(seen))) {
    const used = Number((await env.KV.get(`quota:${day}`)) ?? 0);
    if (used >= Number(env.DAILY_CAP)) return text('daily cap reached', 429);
    await env.KV.put(`quota:${day}`, String(used + 1), { expirationTtl: 172_800 });
    await env.KV.put(seen, '1', { expirationTtl: 172_800 });
  }

  // A push to the same PR supersedes the previous commit. Its checks are closed here, so the
  // watchdog never has to call a cancelled job stuck.
  const previous = await env.KV.get(`head:${pr.number}`);
  if (previous && previous !== pr.head.sha) {
    const specs = await jobSpecs(env);
    await cancelStale(env, body.installation?.id, specs, body.repository.full_name, previous);
  }
  await env.KV.put(`head:${pr.number}`, pr.head.sha, { expirationTtl: 7 * 86_400 });

  const number: number = pr.number;
  const base: string = pr.base.ref;
  if (body.installation?.id) await env.KV.put('installation', String(body.installation.id));
  const specs = await jobSpecs(env);

  await Promise.all(
    // One message per job, the dispatch happening in the consumer: eight jobs inside this one request
    // run through the subrequest budget, and the tail of them silently loses its checks.
    specs.map((spec) =>
      env.WATCHDOG.send({
        job: spec.id,
        kind: 'start',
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
    { kind: 'ensure', job: '', repo: body.repository.full_name, key: '', pr: number, sha, tries: 0, base, baseSha: pr.base?.sha ?? null, headRef: pr.head?.ref ?? null, installationId: body.installation?.id },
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

    const pool = await env.KV.get(`poolof:${sha}:${job}`);
    if (pool) {
      await unmarkLive(env, pool, sha, job);
      await recordOutcome(env, pool, 'cancelled');
    }

    // Releases the ring and the subscriber count; nothing else will call `/done` now.
    if (key) await env.ROOMS.get(env.ROOMS.idFromName(key)).fetch(`https://room/${key}/done`, { method: 'POST' });
  }
}

/** Runs a side effect whose failure must not change the outcome. */
async function safe(run: () => Promise<unknown>) {
  try {
    await run();
  } catch {
    /* the job is already dispatched or already closed */
  }
}

/**
 * Jobs running on a pool, counted as the keys under it rather than a counter: a counter never
 * recovers from a missed decrement, and every path that ends a run has to remember a number. A key
 * carries its own deadline instead, so a leak heals within the TTL.
 */
const board = (env: Env) => env.BOARD.get(env.BOARD.idFromName('pools'));

/** Occupancy lives in the board: KV listings are a snapshot that lags behind a write. */
async function inFlight(env: Env, pool: string): Promise<number> {
  const response = await board(env).fetch('https://board/count');
  const { counts } = (await response.json()) as { counts: Record<string, number> };
  return counts[pool] ?? 0;
}

async function markLive(env: Env, pool: string, sha: string, job: string) {
  await board(env).fetch(`https://board/take?key=${sha}:${job}&pool=${pool}`);
}

/** Claim a pool for this job and get the ranked candidates in one atomic answer. */
async function take(env: Env, sha: string, job: string): Promise<{ pool: string | null; pools: string[] }> {
  const response = await board(env).fetch(`https://board/take?key=${sha}:${job}`);
  return (await response.json()) as { pool: string | null; pools: string[] };
}

async function unmarkLive(env: Env, pool: string, sha: string, job: string) {
  await board(env).fetch(`https://board/release?key=${sha}:${job}`);
}

/** Consecutive failures, halved back on every success so a recovered pool returns. */
async function health(env: Env, pool: string): Promise<{ ok: number; fails: number }> {
  const [ok, byPool] = await Promise.all([env.KV.get(`ok:${pool}`), env.KV.get('fails:byPool')]);
  const fails = (JSON.parse(byPool ?? '{}') as Record<string, number>)[pool] ?? 0;
  return { ok: Number(ok ?? 0), fails };
}

async function recordOutcome(env: Env, pool: string, result: string) {
  const { ok, fails } = await health(env, pool);

  if (result === 'success') {
    await env.KV.put(`ok:${pool}`, String(ok + 1), { expirationTtl: 86_400 });
    const all = JSON.parse((await env.KV.get('fails:byPool')) ?? '{}') as Record<string, number>;
    all[pool] = Math.floor(fails / 2);
    await env.KV.put('fails:byPool', JSON.stringify(all), { expirationTtl: 86_400 });
    return;
  }

  const all = JSON.parse((await env.KV.get('fails:byPool')) ?? '{}') as Record<string, number>;
  all[pool] = fails + 1;
  await env.KV.put('fails:byPool', JSON.stringify(all), { expirationTtl: 86_400 });
}

/**
 * Picks where a job runs. Idle beats busy, healthy beats failing, weight breaks the rest. The last
 * ranked pool is returned even when everything looks sick, so a bad minute never stops a build.
 */
/** Ranked, best first. The callers try them in order, so a dead pool costs one attempt, not the job. */
/** Ranked pools without claiming one; kept for callers that only need the order. */
export async function pickPool(env: Env): Promise<Pool[]> {
  const scored = await Promise.all(
    pools(env).map(async (pool) => {
      const [{ fails }, busy] = await Promise.all([health(env, pool.id), inFlight(env, pool.id)]);
      return { pool, busy, full: pool.max !== undefined && busy >= pool.max, score: pool.weight - fails * 40 - busy * 20 };
    }),
  );

  // Full pools go last rather than out: a burst must still land somewhere, but not eight jobs on one
  // runner. The weight only decides between pools that can take more.
  return scored.sort((a, b) => Number(a.full) - Number(b.full) || b.score - a.score).map((entry) => entry.pool);
}

type Run = { sha: string; pr: number | null; base: string | null; baseSha: string | null; headRef: string | null; installationId: number | undefined };

/**
 * Opens the check, records the panel key and dispatches one job. Shared by a new run and a rerun,
 * so a retried stage gets the same check name, key shape and watchdog as the first attempt.
 */
async function startJob(env: Env, installationId: number | undefined, spec: JobSpec, run: Run): Promise<void> {
  const job = spec.id;
  const claim = await take(env, run.sha, job);
  if (!claim.pool) throw new Error('no pool available');
  const byId = new Map(pools(env).map((pool) => [pool.id, pool]));
  const candidates = claim.pools.map((id) => byId.get(id)).filter((pool) => pool !== undefined);
  const checks = await installToken(env, spec.repo, { checks: 'write' }, installationId);
  const ts = String(Date.now());
  const key = `logs/${job}/${run.sha}-${ts}-${crypto.randomUUID()}`;

  // The check exists before the run does, so its details link works while the log is still being
  // written; the run page needs the key before anything is written, so it lives in KV for the run.
  const exp = Math.floor(Date.now() / 1000) + 3600;
  // The run page is the retry door, so it outlives the log link: a timeout found the next morning
  // still has to be re-runnable without a push.
  const runExp = Math.floor(Date.now() / 1000) + 7 * 86_400;
  const detailsUrl = `${env.VIEWER_BASE}/r/${run.sha}?exp=${runExp}&sig=${await logSignature(`run/${run.sha}`, runExp, env.RELAY_SECRET)}`;
  // Every running summary carries the same shape, the retry hint included: a red check is the one
  // place a person looks, and the run page is where the retry lives.
  const summaryFor = async (poolId: string) =>
    [
      `\`${run.sha}\`${run.pr ? ` · #${run.pr}` : ''}`,
      `pool: ${poolId}`,
      `log: ${env.VIEWER_BASE}/log/${run.sha}/${job}?exp=${exp}&sig=${await logSignature(`run/${run.sha}`, exp, env.RELAY_SECRET)}`,
      '**Stuck or red?** Retry from the run page above. Push only if the change itself is wrong — a push supersedes this run.',
    ].join('\n\n');

  await createCheck(env, checks, spec.repo, run.sha, checkName(job, spec.name), {
    detailsUrl,
    status: 'in_progress',
    summary: await summaryFor(candidates[0].id),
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

  // The check opens before a pool is known; the summary records one as soon as a pool takes it.
  const notePool = async (poolId: string) => {
    await updateSummary(env, checks, spec.repo, run.sha, checkName(job, spec.name), await summaryFor(poolId));
  };

  // Two attempts across pools: the second pool is the fallback for a dead first one.
  let lastError: unknown;
  for (const pool of candidates.slice(0, 2)) {
    try {
      // Claim before dispatching: the window between reading the counts and writing them is exactly
      // what let a burst of eight all see an empty pool and all pick it.
      await safe(() => markLive(env, pool.id, run.sha, job));
      const token = await installToken(env, pool.repo, { contents: 'write' }, run.installationId);
      await dispatch(env, pool.repo, token, { ...payload, ctx: { ...payload.ctx, runsOn: JSON.stringify(pool.runsOn) } });
      await safe(() => env.KV.put(`poolof:${run.sha}:${job}`, pool.id, { expirationTtl: 7 * 86_400 }));
      await safe(() => notePool(pool.id));

      // The message carries everything a later attempt needs, so a probe can redispatch without
      // the check or the spec still being at hand.
      const watchdog: WatchdogMessage = {
        job,
        name: spec.name,
        repo: spec.repo,
        key,
        pr: run.pr,
        sha: run.sha,
        tries: 0,
        base: run.base,
        baseSha: run.baseSha,
        headRef: run.headRef,
        installationId: run.installationId,
        script: spec.script,
        args: spec.args,
        timeout: spec.timeout,
        pool: pool.id,
        tried: [pool.id],
      };

      // Nothing picked it up within a minute → move it on. Both attempts share a concurrency group,
      // so the new run cancels the old one instead of running beside it.
      await env.WATCHDOG.send({ ...watchdog, kind: 'probe' }, { delaySeconds: PROBE_SECONDS });
      await env.WATCHDOG.send(watchdog, { delaySeconds: spec.timeout ?? WATCHDOG_SECONDS });
      return;
    } catch (error) {
      console.log(`${job}/${pool.id} failed: ${error instanceof Error ? error.message : error}`);
      lastError = error;
    }
  }

  await closeCheck(env, checks, spec.repo, run.sha, checkName(job, spec.name), {
    conclusion: 'failure',
    title: `${job} could not be dispatched`,
    summary: `${lastError instanceof Error ? lastError.message : lastError}\n\nTried ${candidates.slice(0, 2).map((pool) => pool.id).join(', ')}. Nothing ran, so this is the relay, not the change.`,
  }, key);
  await env.KV.put(`result:${run.sha}:${job}`, 'dispatch-failed', { expirationTtl: 7 * 86_400 });

}

/**
 * Sends an already-open job to another pool. Same key and check, so the log page and the panel keep
 * pointing at one run; only the pool that takes it changes.
 */
async function redispatch(env: Env, body: WatchdogMessage, pool: Pool, tried: string[]): Promise<void> {
  const ts = String(Date.now());
  const token = await installToken(env, pool.repo, { contents: 'write' }, body.installationId);

  await dispatch(env, pool.repo, token, {
    key: body.key,
    sig: await dispatchSignature(body.repo, body.sha, body.job, ts, env.RELAY_SECRET),
    ctx: {
      job: body.job,
      repo: body.repo,
      script: body.script ?? body.job,
      name: body.name ?? '',
      args: body.args ?? '',
      base: body.base ?? null,
      baseSha: body.baseSha ?? null,
      headRef: body.headRef ?? null,
      pr: body.pr,
      sha: body.sha,
      ts,
      runsOn: JSON.stringify(pool.runsOn),
    },
  });

  await safe(() => markLive(env, pool.id, body.sha, body.job));
  await safe(() => env.KV.put(`poolof:${body.sha}:${body.job}`, pool.id, { expirationTtl: 7 * 86_400 }));
  await safe(() => noteOnCheck(env, body, pool.id));

  const next: WatchdogMessage = { ...body, pool: pool.id, tried: [...tried, pool.id] };
  await env.WATCHDOG.send({ ...next, kind: 'probe' }, { delaySeconds: PROBE_SECONDS });
  await env.WATCHDOG.send(next, { delaySeconds: body.timeout ?? WATCHDOG_SECONDS });
}

/**
 * Puts the pool on the open check. Advisory: an install that cannot patch the summary still runs.
 */
async function noteOnCheck(env: Env, body: WatchdogMessage, poolId: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sig = await logSignature(`run/${body.sha}`, exp, env.RELAY_SECRET);
  const token = await installToken(env, body.repo, { checks: 'write' }, body.installationId);
  const summary = `\`${body.sha}\`${body.pr ? ` · #${body.pr}` : ''}\n\npool: ${poolId}\n\nlog: ${env.VIEWER_BASE}/log/${body.sha}/${body.job}?exp=${exp}&sig=${sig}`;

  await updateSummary(env, token, body.repo, body.sha, checkName(body.job, body.name), summary);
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
    const result = url.searchParams.get('result') ?? 'unknown';
    await env.KV.put(`result:${sha}:${job}`, result, { expirationTtl: 7 * 86_400 });

    const pool = await env.KV.get(`poolof:${sha}:${job}`);
    if (pool) {
      await unmarkLive(env, pool, sha, job);
      await recordOutcome(env, pool, result);
    }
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
const B64URL = /[-_]/g;

function b64urlBytes(value: string): Uint8Array {
  const padded = value.replace(B64URL, (c) => (c === '-' ? '+' : '/'));
  return Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

/** Access public keys, cached: they rotate rarely and a fetch per request would be wasteful. */
async function accessKeys(env: Env): Promise<JsonWebKey[]> {
  const cached = await env.KV.get('access:keys');
  if (cached) return JSON.parse(cached) as JsonWebKey[];

  const response = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  if (!response.ok) return [];

  const { keys } = (await response.json()) as { keys: JsonWebKey[] };
  await env.KV.put('access:keys', JSON.stringify(keys), { expirationTtl: 3600 });
  return keys;
}

/**
 * True when the request carries an Access JWT this app issued. Only ever a second way in: the
 * signature path stays, so a script without a browser session still works.
 */
async function verifyAccess(request: Request, env: Env): Promise<boolean> {
  const jwt = request.headers.get('cf-access-jwt-assertion');
  if (!jwt || !env.ACCESS_AUD) return false;

  const [head, body, signature] = jwt.split('.');
  if (!head || !body || !signature) return false;

  try {
    const claims = JSON.parse(new TextDecoder().decode(b64urlBytes(body))) as { aud?: string[] | string; exp?: number };
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud ?? ''];
    if (!audience.includes(env.ACCESS_AUD)) return false;
    if (claims.exp && Date.now() / 1000 > claims.exp) return false;

    const header = JSON.parse(new TextDecoder().decode(b64urlBytes(head))) as { kid?: string };
    const jwk = (await accessKeys(env)).find((key) => (key as { kid?: string }).kid === header.kid);
    if (!jwk) return false;

    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlBytes(signature),
      new TextEncoder().encode(`${head}.${body}`),
    );
  } catch {
    return false;
  }
}

async function rerun(url: URL, request: Request, env: Env): Promise<Response> {
  const sha = url.pathname.slice('/rerun/'.length);
  const exp = Number(url.searchParams.get('exp') ?? 0);
  const sig = url.searchParams.get('sig') ?? '';

  // Either a link signature, or whoever Access let through. The signature expires with the link; a
  // signed-in teammate does not, so an old timeout stays re-runnable tomorrow.
  const viaSignature = Boolean(sha) && (!exp || Date.now() / 1000 <= exp) &&
    timingSafeEqual(await logSignature(`run/${sha}`, exp, env.RELAY_SECRET), sig);
  if (!sha) return text('no sha', 400);
  if (!viaSignature && !(await verifyAccess(request, env))) return text('bad signature or not signed in', 403);

  const failed = url.searchParams.get('mode') === 'failed';
  const installation = Number((await env.KV.get('installation')) ?? 0);
  if (!installation) return text('no installation record; push once to record it', 409);

  const targets: JobSpec[] = [];
  for (const spec of await jobSpecs(env)) {
    if (failed && (await env.KV.get(`result:${sha}:${spec.id}`)) !== 'failure') continue;
    targets.push(spec);
  }
  if (!targets.length) return json({ started: 0 });

  // A rerun has no payload: recover the PR so the build still knows what to diff against, otherwise
  // the size gate has an empty base and fails on `origin/...HEAD`.
  const pull = await pullFor(env.PRIVATE_REPO, sha, await installToken(env, env.PRIVATE_REPO, { pull_requests: 'read' }, installation)).catch(() => null);
  const run = {
    sha,
    pr: pull?.number ?? null,
    base: pull?.base ?? null,
    baseSha: pull?.baseSha ?? null,
    headRef: pull?.headRef ?? null,
    installationId: installation,
  };

  await Promise.all(targets.map((spec) => startJob(env, installation, spec, run)));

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
