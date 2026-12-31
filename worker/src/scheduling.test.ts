import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { hmac } from './crypto';
import { emptyState, transition } from './poolState';
import type { Env, Pool } from './env';

let dispatches: any[] = [];
let createdChecks: any[] = [];
let prClosed = false;
let prVersion = 1;
let prSequence = 0;
let nextId = 900;
mock.module('./github', () => ({
  installToken: async () => 'test-app-token',
  pullFor: async () => null,
  closeCheck: async (...args: any[]) => { patches.push({ url: 'legacy-check', body: args[5] }); },
  createCheckRetrying: async (...args: any[]) => { createdChecks.push(args); return ++nextId; },
  dispatch: async (...args: any[]) => { dispatches.push(args[3]); },
}));
const { startJob, started, done, handleWatchdog, cancelAttempt } = await import('./scheduling');
const config: Pool[] = [
  { id: 'self', repo: 'org/private', weight: 12, max: 1, runsOn: ['self-hosted'] },
  { id: 'public', repo: 'org/public', weight: 9, max: 1, runsOn: ['ubuntu-latest'] },
];
let env: Env;
let kv: Map<string, string>;
let objects: Map<string, string>;
let queue: any[];
let state: ReturnType<typeof emptyState>;
let patches: { url: string; body: any }[];
let failPatch: boolean;
const originalFetch = globalThis.fetch;
const run = { sha: 'abc123', pr: 12, base: 'main', baseSha: 'base', headRef: 'fix/test', installationId: 1 };
const spec = { id: 'pr-gates', name: 'PR Gates', repo: 'org/private' };
beforeEach(() => {
  dispatches = []; createdChecks = []; prClosed = false; prVersion = 1; prSequence = 0; kv = new Map(); objects = new Map(); queue = []; state = emptyState(); patches = []; failPatch = false;
  env = {
    POOLS: JSON.stringify(config), RELAY_SECRET: 'test-secret', VIEWER_BASE: 'https://ci.test', PRIVATE_REPO: 'org/private',
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value); } },
    LOGS: { put: async (key: string, body: string) => { objects.set(key, body); } },
    WATCHDOG: { send: async (body: any, options: any) => { queue.push({ body, options }); } },
    BOARD: { idFromName: () => 'board', get: () => ({ fetch: async (input: string) => {
      const url = new URL(input);
      if (url.pathname === '/pr-observe') return Response.json({ version: ++prSequence });
      if (url.pathname === '/settle' && url.searchParams.has('closedVersion') && (!prClosed || Number(url.searchParams.get('closedVersion')) !== prVersion)) return Response.json({ accepted: false });
      if (url.pathname === '/pr-close') { prClosed = true; return Response.json({ closed: true }); }
      if (url.pathname === '/pr-open') { prClosed = false; return Response.json({ closed: false }); }
      if (url.pathname === '/pr-status') return Response.json({ closed: prClosed, version: prVersion });
      return Response.json(transition(state, config, url.pathname.slice(1), {
        key: url.searchParams.get('key') ?? '', pool: url.searchParams.get('pool') ?? undefined,
        owner: url.searchParams.get('owner') ?? undefined, outcome: url.searchParams.get('outcome') ?? undefined,
        exclude: url.searchParams.getAll('exclude'),
        slot: url.searchParams.get('slot') ?? undefined, next: url.searchParams.get('next') ?? undefined, force: url.searchParams.get('force') ?? undefined, generation: url.searchParams.get('generation') ?? undefined,
      }, Date.now()));
    } }) },
    ROOMS: { idFromName: () => 'room', get: () => ({ fetch: async () => new Response('ok') }) },
  } as unknown as Env;
  globalThis.fetch = (async (url: any, options: any) => {
    patches.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response('', { status: failPatch ? 403 : 200 });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = originalFetch; });
const key = () => kv.get('private:runkey:abc123:pr-gates')!;
async function call(path: string, logKey = key(), params: Record<string, string> = {}) {
  const url = new URL(`https://ci.test/${path}/${logKey}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const req = new Request(url, { method: 'POST', headers: { 'x-ingest-sig': await hmac(logKey, env.RELAY_SECRET) } });
  return (path === 'started' ? started : done)(req, url, env);
}


function ageDispatch(logKey: string, seconds: number) {
  const attempt = JSON.parse(kv.get(`attempt:${logKey}`)!);
  attempt.dispatchedAt = Date.now() - seconds * 1000;
  kv.set(`attempt:${logKey}`, JSON.stringify(attempt));
}

test('three minutes of runner initialization keeps the same attempt claimable', async () => {
  await startJob(env, 1, spec, run);
  const initial = key();
  ageDispatch(initial, 180);
  await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
  expect(key()).toBe(initial);
  expect(dispatches).toHaveLength(1);
  expect((await call('started', initial, { run: 'slow-initializing-runner' })).status).toBe(200);
  expect(state.failures.self).toBeUndefined();
});

test('an in-flight record from before dispatchedAt was introduced gets the same grace', async () => {
  await startJob(env, 1, spec, run);
  const initial = key();
  const attempt = JSON.parse(kv.get(`attempt:${initial}`)!);
  delete attempt.dispatchedAt;
  attempt.createdAt = Date.now() - 180_000;
  kv.set(`attempt:${initial}`, JSON.stringify(attempt));
  await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
  expect(key()).toBe(initial);
  expect(dispatches).toHaveLength(1);
});

test('unclaimed work migrates at the five minute boundary, not before', async () => {
  await startJob(env, 1, spec, run);
  const initial = key();
  const probe = queue.find((item) => item.body.kind === 'probe').body;
  ageDispatch(initial, 299);
  await handleWatchdog(env, probe);
  expect(key()).toBe(initial);
  ageDispatch(initial, 300);
  await handleWatchdog(env, probe);
  expect(key()).not.toBe(initial);
  expect(dispatches).toHaveLength(2);
  expect((await call('started', initial, { run: 'late-runner' })).status).toBe(409);
});

const poolOf = (job: string) => JSON.parse(kv.get(`attempt:${kv.get(`private:runkey:abc123:${job}`)}`)!).pool;
test('a job tries its own pools in order, whatever the weights say, and takes the next one when the first is full', async () => {
  const gates = { ...spec, pools: ['public', 'self'] };
  await startJob(env, 1, gates, run);
  expect(poolOf('pr-gates')).toBe('public');
  await startJob(env, 1, { ...gates, id: 'second' }, run);
  expect(poolOf('second')).toBe('self');
  await startJob(env, 1, { ...gates, id: 'third' }, run);
  expect(poolOf('third')).toBeUndefined();
  expect(state.leases.map((lease) => lease.pool)).toEqual(['public', 'self']);
});

test('a job whose first pool never starts it moves to its next pool, then fails once its list is used up', async () => {
  await startJob(env, 1, { ...spec, pools: ['public', 'self'] }, run);
  for (const expected of ['self', undefined]) {
    const current = key();
    ageDispatch(current, 300);
    await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe' && item.body.key === current).body);
    if (expected) expect(poolOf('pr-gates')).toBe(expected);
  }
  expect(dispatches).toHaveLength(2);
  expect(patches.at(-1)?.body.conclusion).toBe('failure');
});

test('a job never leaves its own list, and jobs without one keep the weights', async () => {
  await startJob(env, 1, { ...spec, pools: ['public'] }, run);
  await startJob(env, 1, { ...spec, id: 'only-public', pools: ['public'] }, run);
  expect(poolOf('only-public')).toBeUndefined();
  await startJob(env, 1, { ...spec, id: 'tests' }, run);
  expect(poolOf('tests')).toBe('self');
});

test('time waiting for pool capacity does not consume runner initialization grace', async () => {
  await startJob(env, 1, spec, run);
  await startJob(env, 1, { ...spec, id: 'occupant' }, run);
  await startJob(env, 1, { ...spec, id: 'queued' }, run);
  const queuedKey = kv.get('private:runkey:abc123:queued')!;
  const attempt = JSON.parse(kv.get(`attempt:${queuedKey}`)!);
  attempt.createdAt = Date.now() - 10 * 60_000;
  kv.set(`attempt:${queuedKey}`, JSON.stringify(attempt));
  await cancelAttempt(env, key());
  const probe = queue.find((item) => item.body.kind === 'probe' && item.body.key === queuedKey).body;
  await handleWatchdog(env, probe);
  await handleWatchdog(env, probe);
  expect(kv.get('private:runkey:abc123:queued')).toBe(queuedKey);
  expect(dispatches).toHaveLength(3);
  expect(JSON.parse(kv.get(`attempt:${queuedKey}`)!).dispatchedAt).toBeGreaterThan(attempt.createdAt + 9 * 60_000);
});

describe('relay lifecycle', () => {
  test('a terminal result is immutable when cancellation races a late completion', async () => {
    await startJob(env, 1, spec, run);
    await call('started', key(), { run: 'run1' });
    await Promise.all([cancelAttempt(env, key()), call('done', key(), { run: 'run1', result: 'success' })]);
    const conclusions = patches.filter((patch) => patch.body.conclusion).map((patch) => patch.body.conclusion);
    expect(new Set(conclusions).size).toBe(1);
    expect(conclusions[0]).toBe('cancelled');
  });
  test('first-attempt archive failure is recovered by queue redelivery before dispatch', async () => {
    const put = env.LOGS.put;
    let fail = true;
    env.LOGS.put = (async (...args: any[]) => {
      if (fail) { fail = false; throw new Error('R2 unavailable'); }
      return (put as any).apply(env.LOGS, args);
    }) as typeof env.LOGS.put;
    await expect(startJob(env, 1, spec, run)).rejects.toThrow('R2 unavailable');
    await startJob(env, 1, spec, run);
    const slot = state.slots['private:abc123:pr-gates'];
    expect(slot.until - Date.now()).toBeGreaterThan(60_000);
    await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
    expect(dispatches).toHaveLength(1);
  });

  test('concurrent redeliveries reserve only one logical job even before KV is populated', async () => {
    await Promise.all(Array.from({ length: 8 }, () => startJob(env, 1, spec, run)));
    expect(dispatches).toHaveLength(1);
    expect(state.leases).toHaveLength(1);
  });
  test('queued starts for an older PR head are ignored', async () => {
    kv.set('private:head:12', 'new-sha');
    await startJob(env, 1, spec, run);
    expect(dispatches).toHaveLength(0);
    expect(patches).toHaveLength(0);
  });
  test('a migrated attempt can be cancelled and rejects a late owner result', async () => {
    await startJob(env, 1, spec, run);
    ageDispatch(key(), 300);
    await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
    const migrated = key();
    expect(JSON.parse(kv.get(`attempt:${migrated}`)!).finishedAt).toBeUndefined();
    await call('started', migrated, { run: 'run2' });
    await cancelAttempt(env, migrated);
    expect(state.leases).toHaveLength(0);
    expect((await call('done', migrated, { run: 'run2', result: 'success' })).status).toBe(409);
    expect(patches.at(-1)?.body.conclusion).toBe('cancelled');
  });
  test('a failed KV pointer write during migration is repaired by a pre-existing recovery message', async () => {
    await startJob(env, 1, spec, run);
    ageDispatch(key(), 300);
    const old = key();
    const put = env.KV.put;
    let fail = true;
    env.KV.put = (async (k: string, value: string, options: any) => {
      if (k === 'private:runkey:abc123:pr-gates' && value !== old && fail) { fail = false; throw new Error('KV unavailable'); }
      return put.call(env.KV, k, value, options);
    }) as typeof env.KV.put;
    await expect(handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body)).rejects.toThrow('KV unavailable');
    const resume = queue.find((item) => item.body.kind === 'probe' && item.body.key !== old).body;
    await handleWatchdog(env, resume);
    expect(key()).toBe(resume.key);
    expect(dispatches).toHaveLength(2);
    expect(state.leases[0].pool).toBe('public');
  });
  test('a rejected or forged completion cannot change the named check', async () => {
    await startJob(env, 1, spec, run);
    const url = new URL(`https://ci.test/done/${key()}?run=forged&result=success`);
    const count = patches.length;
    expect((await done(new Request(url, { method: 'POST', headers: { 'x-ingest-sig': 'wrong' } }), url, env)).status).toBe(403);
    expect(patches).toHaveLength(count);
  });

  test('checks link to their own job log with the hash fragment', async () => {
    await startJob(env, 1, spec, run);
    expect(createdChecks[0][5].detailsUrl).toMatch(/#job=pr-gates$/);
    const summary = patches.find((patch) => patch.body.output?.summary)?.body.output.summary;
    expect(summary).toContain('#job=pr-gates');
  });
  test('named check is closed by its exact id, with pool history retained', async () => {
    await startJob(env, 1, spec, run);
    const id = patches[0].url;
    expect((await call('started', key(), { run: 'https://github.com/org/private/actions/runs/123', runner: 'self-1' })).status).toBe(200);
    expect((await call('done', key(), { run: 'https://github.com/org/private/actions/runs/123', result: 'failure' })).status).toBe(200);
    expect(patches.at(-1)?.url).toBe(id);
    expect(patches.at(-1)?.body.conclusion).toBe('failure');
    expect(kv.get('private:done:abc123:pr-gates')).toBe(key());
    const record = JSON.parse([...objects.values()][0]);
    expect(record).toMatchObject({ pool: 'self', runner: 'self-1', result: 'failure', checkId: nextId });
    expect(state.failures.self).toBeUndefined();
  });
  test('failed GitHub acknowledgement leaves no done marker and watchdog retries the same check', async () => {
    await startJob(env, 1, spec, run);
    await call('started', key(), { run: 'run1' });
    failPatch = true;
    await expect(call('done', key(), { run: 'run1', result: 'success' })).rejects.toThrow('check update failed');
    expect(kv.get('private:done:abc123:pr-gates')).toBeUndefined();
    failPatch = false;
    await handleWatchdog(env, queue.find((item) => !item.body.kind).body);
    expect(kv.get('private:done:abc123:pr-gates')).toBe(key());
    expect(dispatches).toHaveLength(1);
  });
  test('a queued job migrates once and stale messages or workflow results cannot affect its replacement', async () => {
    await startJob(env, 1, spec, run);
    ageDispatch(key(), 300);
    const old = key();
    const probe = queue.find((item) => item.body.kind === 'probe').body;
    await handleWatchdog(env, probe);
    expect(key()).not.toBe(old);
    expect(dispatches).toHaveLength(2);
    expect(JSON.parse(dispatches[1].ctx.runsOn)).toEqual(['ubuntu-latest']);
    expect((await call('started', old, { run: 'old-run' })).status).toBe(409);
    await handleWatchdog(env, probe);
    await handleWatchdog(env, queue.find((item) => !item.body.kind).body);
    expect(dispatches).toHaveLength(2);
    expect(state.leases).toHaveLength(1);
    expect(state.leases[0].pool).toBe('public');
  });
  test('started work is never redispatched, duplicate owners are rejected', async () => {
    await startJob(env, 1, spec, run);
    await call('started', key(), { run: 'run1' });
    expect((await call('started', key(), { run: 'run2' })).status).toBe(409);
    await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
    expect(dispatches).toHaveLength(1);
    await handleWatchdog(env, queue.find((item) => !item.body.kind).body);
    expect(dispatches).toHaveLength(1);
    expect(patches.at(-1)?.body.conclusion).toBe('failure');
  });
  test('redelivery does not open another check and an explicit rerun uses a fresh attempt', async () => {
    await startJob(env, 1, spec, run);
    const old = key();
    await startJob(env, 1, spec, run);
    expect(dispatches).toHaveLength(1);
    await cancelAttempt(env, old);
    await startJob(env, 1, spec, run, true);
    expect(key()).not.toBe(old);
    expect(dispatches).toHaveLength(2);
    expect((await call('done', old, { run: 'old-run', result: 'success' })).status).toBe(409);
  });
  test('an acknowledged result is idempotent and stale watchdog messages do not dispatch again', async () => {
    await startJob(env, 1, spec, run);
    await call('started', key(), { run: 'run1' });
    await call('done', key(), { run: 'run1', result: 'success' });
    expect((await call('done', key(), { run: 'run1', result: 'success' })).status).toBe(200);
    for (const item of [...queue]) await handleWatchdog(env, item.body);
    expect(dispatches).toHaveLength(1);
  });
});

test('legacy executor completion repairs only its current relay check using the relay App', async () => {
  const legacyKey = 'logs/pr-gates/abc123-old';
  kv.set('private:runkey:abc123:pr-gates', legacyKey);
  const originalGet = env.KV.get;
  env.PRIVATE_REPO = 'org/private';
  env.KV.get = (async (k: string, type: string) => k === 'jobs' && type === 'json' ? [spec] : originalGet.call(env.KV, k)) as typeof env.KV.get;
  globalThis.fetch = (async (url: any, options: any) => {
    if (String(url).includes('/commits/')) return Response.json({ check_runs: [
      { id: 100, name: 'PR Gates', status: 'in_progress', app: { slug: 'lobehub-cloud-build-relay' }, details_url: 'https://ci.test/r/abc123' },
      { id: 101, name: 'PR Gates', status: 'in_progress', app: { slug: 'github-actions' }, details_url: 'https://ci.test/r/abc123' },
    ] });
    patches.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response('ok');
  }) as typeof fetch;
  expect((await call('done', legacyKey, { result: 'failure' })).status).toBe(200);
  expect(patches).toHaveLength(1);
  expect(patches[0].url).toEndWith('/check-runs/100');
  expect(patches[0].body.conclusion).toBe('failure');
  expect(kv.get('private:done:abc123:pr-gates')).toBe(legacyKey);
});


test('legacy jobs without a reported result still fail at their watchdog deadline', async () => {
  const legacyKey = 'logs/pr-gates/abc123-old';
  kv.set('private:runkey:abc123:pr-gates', legacyKey);
  await handleWatchdog(env, { ...run, job: spec.id, name: spec.name, repo: spec.repo, key: legacyKey, tries: 0 });
  expect(patches[0].body.conclusion).toBe('failure');
  expect(kv.get('private:result:abc123:pr-gates')).toBe('failure');
  expect(kv.get('private:done:abc123:pr-gates')).toBe(legacyKey);
});


test('a rerun finishes the prior acknowledged-by-executor result before replacing its slot', async () => {
  await startJob(env, 1, spec, run);
  const old = key();
  await call('started', old, { run: 'run1' });
  failPatch = true;
  await expect(call('done', old, { run: 'run1', result: 'success' })).rejects.toThrow('check update failed');
  failPatch = false;
  await cancelAttempt(env, old);
  expect(kv.get('private:done:abc123:pr-gates')).toBe(old);
  expect(patches.at(-1)?.body.conclusion).toBe('success');
  await startJob(env, 1, spec, run, true);
  expect(key()).not.toBe(old);
});


test('a queued start and a late runner claim stop after the PR closes', async () => {
  prClosed = true;
  await startJob(env, 1, spec, run);
  expect(dispatches).toHaveLength(0);
  expect(createdChecks).toHaveLength(0);
  prClosed = false;
  await startJob(env, 1, spec, run);
  prClosed = true;
  expect((await call('started', key(), { run: 'late' })).status).toBe(409);
  await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
  expect(dispatches).toHaveLength(1);
  expect(patches.at(-1)?.body.conclusion).toBe('cancelled');
});

const { planJobs } = await import('./planning');
test('workflow-only planning emits skipped required checks and only schedules the gates', async () => {
  const jobs = ['pr-gates', 'web-build', 'test-app-1', 'test-app-2', 'test-packages']
    .map((id) => ({ id, repo: 'org/private', name: id === 'test-packages' ? 'Test Packages' : undefined }));
  const selected = await planJobs(env, jobs, run.sha, ['.github/workflows/relay-build.yml'], 1);
  expect(selected.map((job) => job.id)).toEqual(['pr-gates']);
  expect(createdChecks).toHaveLength(4);
  expect(createdChecks.every((args) => args[5].conclusion === 'skipped')).toBe(true);
  expect(createdChecks.find((args) => args[4] === 'Test Packages')).toBeDefined();
  expect(dispatches).toHaveLength(0);
  expect(state.leases).toHaveLength(0);
});

// The webhook is exercised through the real router; only Cloudflare runtime classes are stubbed.
mock.module('cloudflare:workers', () => ({ DurableObject: class {} }));
const worker = (await import('./index')).default;
async function webhookRequest(action: string, stateValue: string, files: any[], expected = files.length) {
  env.PRIVATE_REPO = 'org/private'; env.GH_WEBHOOK_SECRET = 'webhook-fixture';
  const jobs = ['pr-gates', 'web-build', 'test-app-1', 'test-app-2', 'test-packages'].map((id) => ({ id, repo: 'org/private' }));
  const get = env.KV.get;
  env.KV.get = (async (k: string, type: string) => k === 'jobs' && type === 'json' ? jobs : get.call(env.KV, k)) as typeof env.KV.get;
  globalThis.fetch = (async (url: any) => Response.json(String(url).includes('/files?') ? files : {
    state: stateValue, updated_at: new Date().toISOString(), head: { sha: run.sha }, changed_files: expected,
  })) as typeof fetch;
  const payload = JSON.stringify({ action, repository: { full_name: env.PRIVATE_REPO }, installation: { id: 1 },
    pull_request: { number: 12, draft: false, head: { sha: run.sha, ref: 'fix/ci' }, base: { ref: 'main', sha: 'base' } },
  });
  return worker.fetch(new Request('https://ci.test/webhook', { method: 'POST', body: payload, headers: {
    'x-github-event': 'pull_request', 'x-hub-signature-256': `sha256=${await hmac(payload, env.GH_WEBHOOK_SECRET)}`,
  } }), env);
}

test('workflow-only webhook dispatches the gates alone, and ensure carries the same reduced plan', async () => {
  expect((await webhookRequest('synchronize', 'open', [{ filename: '.github/workflows/relay-build.yml' }])).status).toBe(202);
  expect(queue.filter((item) => item.body.kind === 'start').map((item) => item.body.job)).toEqual(['pr-gates']);
  expect(queue.find((item) => item.body.kind === 'ensure').body.specs.map((job: any) => job.id)).toEqual(['pr-gates']);
});
test('closed webhook sets the barrier before queued work can dispatch and schedules cancellation', async () => {
  expect((await webhookRequest('closed', 'closed', [])).status).toBe(202);
  expect(prClosed).toBe(true);
  expect(queue.map((item) => item.body.kind)).toEqual(['closed-pr']);
  await startJob(env, 1, spec, run);
  expect(dispatches).toHaveLength(0);
});
test('a stale close delivery cannot close a reopened PR', async () => {
  expect((await webhookRequest('closed', 'open', [])).status).toBe(204);
  expect(prClosed).toBe(false);
  expect(queue).toHaveLength(0);
});


test('a repository listed in the project table runs its own jobs; one that is not listed is ignored', async () => {
  env.GH_WEBHOOK_SECRET = 'webhook-fixture';
  const projects = [{ repo: 'org/private' }, { repo: 'org/lobot', dailyCap: 1, pools: ['public'], jobs: [{ id: 'build', name: 'Build app bundle', repo: 'org/lobot' }] }];
  const get = env.KV.get;
  env.KV.get = (async (k: string, type: string) => (k === 'projects' ? (type === 'json' ? projects : JSON.stringify(projects)) : get.call(env.KV, k, type))) as typeof env.KV.get;
  globalThis.fetch = (async (url: any) => Response.json(String(url).includes('/files?') ? [] : {
    state: 'open', updated_at: new Date().toISOString(), head: { sha: run.sha }, changed_files: 0,
  })) as typeof fetch;
  const deliver = async (repo: string) => {
    const payload = JSON.stringify({ action: 'opened', repository: { full_name: repo }, installation: { id: 1 },
      pull_request: { number: 3, draft: false, head: { sha: run.sha, ref: 'feat/x' }, base: { ref: 'main', sha: 'base' } } });
    return worker.fetch(new Request('https://ci.test/webhook', { method: 'POST', body: payload, headers: {
      'x-github-event': 'pull_request', 'x-hub-signature-256': `sha256=${await hmac(payload, env.GH_WEBHOOK_SECRET)}`,
    } }), env);
  };
  expect((await deliver('lobehub-biz/unlisted')).status).toBe(204);
  expect((await deliver('org/lobot')).status).toBe(202);
  expect(queue.filter((item) => item.body.kind === 'start').map((item) => item.body.job)).toEqual(['build']);
  expect(queue.find((item) => item.body.kind === 'ensure').body.specs.map((job: any) => job.id)).toEqual(['build']);
});

test('a reopened PR at the same SHA gets one fresh generation despite duplicate deliveries', async () => {
  await startJob(env, 1, spec, run);
  const old = key();
  prClosed = true;
  await cancelAttempt(env, old);
  prClosed = false;
  const reopened = { ...run, generation: 'reopened:2026-12-24T07:00:00Z' };
  await startJob(env, 1, spec, reopened);
  const fresh = key();
  expect(fresh).not.toBe(old);
  expect(dispatches).toHaveLength(2);
  await startJob(env, 1, spec, reopened);
  expect(key()).toBe(fresh);
  expect(dispatches).toHaveLength(2);
});

const { cancelSignature } = await import('./closedPr');
test('cross-repo cancellation checks the current private PR state and rejects bad signatures', async () => {
  env.PRIVATE_REPO = 'org/private';
  const now = Date.now();
  const body = { targetRepo: 'org/public', sourceRepo: 'org/private', pr: 12, sha: 'a'.repeat(40), ts: String(now), sig: '' };
  body.sig = await cancelSignature(body.targetRepo, body.sourceRepo, body.pr, body.sha, body.ts, env.RELAY_SECRET);
  const callState = (value = body) => worker.fetch(new Request('https://ci.test/cancel-state', { method: 'POST', body: JSON.stringify(value) }), env);
  globalThis.fetch = (async () => Response.json({ state: 'closed', head: { sha: body.sha }, closed_at: new Date(now - 1000).toISOString() })) as typeof fetch;
  expect(await (await callState()).json()).toEqual({ closed: true });
  globalThis.fetch = (async () => Response.json({ state: 'open', head: { sha: body.sha }, closed_at: null })) as typeof fetch;
  expect(await (await callState()).json()).toEqual({ closed: false });
  globalThis.fetch = (async () => Response.json({ state: 'closed', head: { sha: body.sha }, closed_at: new Date(now + 1000).toISOString() })) as typeof fetch;
  expect(await (await callState()).json()).toEqual({ closed: false });
  expect((await callState({ ...body, sig: 'wrong' })).status).toBe(403);
});

test('closed PR cleanup sends one request per repository and queues one delayed visibility sweep', async () => {
  prClosed = true;
  const ack = mock(() => {});
  const body = { kind: 'closed-pr', job: '', repo: 'org/private', pr: 12, sha: run.sha, key: '', tries: 0 };
  await worker.queue({ messages: [{ body, ack }] } as any, env);
  expect(dispatches).toHaveLength(2);
  expect(dispatches.every((payload) => payload.pr === 12 && payload.sourceRepo === 'org/private' && payload.sig)).toBe(true);
  expect(queue).toHaveLength(1);
  expect(queue[0].body.tries).toBe(1);
  expect(queue[0].options.delaySeconds).toBe(60);
  expect(ack).toHaveBeenCalledTimes(1);
});


test('a close worker interrupted by reopening cannot cancel the new same-SHA attempt', async () => {
  env.PRIVATE_REPO = 'org/private';
  const second = { ...spec, id: 'pr-scope', name: 'PR Scope' };
  const get = env.KV.get;
  let interleave = false;
  env.KV.get = (async (k: string, type: string) => {
    if (k === 'jobs' && type === 'json') return [spec, second];
    if (interleave && k === 'private:runkey:abc123:pr-scope') {
      interleave = false;
      prClosed = false;
      prVersion = 2;
      await startJob(env, 1, second, { ...run, generation: 'reopened:delivery-2' });
    }
    return get.call(env.KV, k);
  }) as typeof env.KV.get;
  await startJob(env, 1, spec, run);
  await startJob(env, 1, second, run);
  prClosed = true;
  prVersion = 1;
  interleave = true;
  const { cancelClosedPr } = await import('./closedPr');
  await cancelClosedPr(env, 'org/private', 12, run.sha, 1, 1);
  const freshKey = kv.get('private:runkey:abc123:pr-scope')!;
  const fresh = JSON.parse(kv.get(`attempt:${freshKey}`)!);
  expect(fresh.generation).toBe('reopened:delivery-2');
  expect(fresh.result).toBeUndefined();
  expect(state.leases.some((lease) => lease.key === freshKey)).toBe(true);
  expect(patches.filter((patch) => patch.url.endsWith(`/check-runs/${fresh.checkId}`)).every((patch) => !patch.body.conclusion)).toBe(true);
});

test('every attempt of a job is indexed for the run page, migrations included', async () => {
  await startJob(env, 1, spec, run);
  const first = key();
  ageDispatch(first, 300);
  await handleWatchdog(env, queue.find((item) => item.body.kind === 'probe').body);
  expect(JSON.parse(kv.get('private:attempts:abc123:pr-gates')!)).toEqual([first, key()]);
});

test('a scope-skipped success is remembered without changing the check conclusion', async () => {
  await startJob(env, 1, spec, run);
  await call('started', key(), { run: 'run1' });
  await call('done', key(), { run: 'run1', result: 'success', skipped: '1' });
  expect(kv.get('private:skipped:abc123:pr-gates')).toBe(key());
  expect(patches.filter((patch) => patch.body.conclusion).map((patch) => patch.body.conclusion)).toEqual(['success']);
});

test('a terminal summary is kept on the attempt for the run page', async () => {
  await startJob(env, 1, spec, run);
  await cancelAttempt(env, key());
  expect(JSON.parse(kv.get(`attempt:${key()}`)!).summary).toBe('Superseded by a newer commit or an explicit retry.');
});
