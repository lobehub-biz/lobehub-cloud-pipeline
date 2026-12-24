import { hmac, logSignature, timingSafeEqual, verifyGithub } from './crypto';
import { LABEL, ENSURE_SECONDS, type Env, type JobSpec, type WatchdogMessage } from './env';
import { closeCheck, installToken, pullFor } from './github';
import { startsRun } from './events';
import { changedFiles } from './scope';
import { planJobs } from './planning';
import { cancelClosedPr, cancellationState } from './closedPr';
import { jobSpecs } from './jobs';
import { logFeed, logList } from './logfeed';
import { prune } from './prune';
import { reconcile } from './reconcile';
import { boardCall, startJob, started, done, handleWatchdog, cancelAttempt } from './scheduling';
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
    if (url.pathname === '/cancel-state' && request.method === 'POST') return cancellationState(request, env);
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
    if (url.pathname.startsWith('/reconcile/') && request.method === 'POST') {
      const sha = url.pathname.slice('/reconcile/'.length);
      const exp = Number(url.searchParams.get('exp') ?? 0);
      const signed = sha && exp > Date.now() / 1000 && timingSafeEqual(await logSignature(`run/${sha}`, exp, env.RELAY_SECRET), url.searchParams.get('sig') ?? '');
      if (!signed && !(await verifyAccess(request, env))) return text('not authorized', 403);
      return json({ changes: await reconcile(env, sha, url.searchParams.get('apply') === 'true') });
    }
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
        if ((body.pr && (await boardPr(env, 'pr-status', body.pr)).closed) || (!body.generation && await env.KV.get(`cancel:${sha}:`))) {
          message.ack();
          continue;
        }

        const missing: JobSpec[] = [];
        for (const spec of body.specs ?? await jobSpecs(env)) {
          const key = await env.KV.get(`runkey:${sha}:${spec.id}`);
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

const boardPr = (env: Env, action: string, pr: number, version?: string) => boardCall(env, action, '', { pr: String(pr), ...(version ? { version } : {}) });

const empty = () => new Response(null, { status: 204 });

async function webhook(request: Request, env: Env): Promise<Response> {
  const raw = await request.text();
  if (!(await verifyGithub(raw, request.headers.get('x-hub-signature-256'), env.GH_WEBHOOK_SECRET))) {
    return text('bad signature', 401);
  }

  const event = request.headers.get('x-github-event');
  const body = JSON.parse(raw) as Record<string, any>;
  if (event !== 'pull_request' || body.repository?.full_name !== env.PRIVATE_REPO) return empty();
  const pr = body.pull_request;
  if (!pr || pr.base?.ref !== 'main' || (!startsRun(event, body, env.PRIVATE_REPO) && body.action !== 'closed')) return empty();
  const pullToken = await installToken(env, env.PRIVATE_REPO, { pull_requests: 'read' }, body.installation?.id);
  const observation = await boardPr(env, 'pr-observe', pr.number);
  const lookup = await fetch(`https://api.github.com/repos/${env.PRIVATE_REPO}/pulls/${pr.number}`, {
    headers: { authorization: `Bearer ${pullToken}`, 'user-agent': 'lobehub-cloud-relay', accept: 'application/vnd.github+json' },
  });
  if (!lookup.ok) throw new Error(`PR state lookup failed (${lookup.status})`);
  const current = await lookup.json() as { state: string; updated_at: string; changed_files: number; head: { sha: string } };
  const version = String(observation.version);
  if (current.state === 'closed') {
    await boardPr(env, 'pr-close', pr.number, version);
    await env.WATCHDOG.send({ kind: 'closed-pr', closeVersion: observation.version, job: '', repo: env.PRIVATE_REPO, sha: current.head.sha, pr: pr.number, key: '', tries: 0, installationId: body.installation?.id });
    return text('', 202);
  }
  // Ignore stale close/push deliveries; current GitHub state decides which generation may run.
  if (body.action === 'closed' || current.head.sha !== pr.head.sha) return empty();
  await boardPr(env, 'pr-open', pr.number, version);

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

  const generation = ['reopened', 'labeled'].includes(body.action) ? `${body.action}:${request.headers.get('x-github-delivery') ?? pr.updated_at ?? current.updated_at}` : undefined;
  const number: number = pr.number;
  const base: string = pr.base.ref;
  if (body.installation?.id) await env.KV.put('installation', String(body.installation.id));
  const files = body.action === 'labeled' && body.label?.name === LABEL ? null : await changedFiles(env.PRIVATE_REPO, number, pullToken, current.changed_files);
  const specs = await planJobs(env, await jobSpecs(env), sha, files, body.installation?.id);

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

  for (const spec of specs) {
    const job = spec.id;
    const key = await env.KV.get(`runkey:${sha}:${job}`);
    if (key && (await cancelAttempt(env, key))) continue;
    if (await env.KV.get(`done:${sha}:${job}`)) continue;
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

  for (const spec of targets) {
    const oldKey = await env.KV.get(`runkey:${sha}:${spec.id}`);
    if (oldKey) await cancelAttempt(env, oldKey);
    await startJob(env, installation, spec, run, true);
  }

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
