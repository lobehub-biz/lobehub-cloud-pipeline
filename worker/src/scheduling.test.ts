import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { hmac } from './crypto';
import { emptyState, transition } from './poolState';
import type { Env, Pool } from './env';

let dispatches: any[] = [];
let nextId = 900;
mock.module('./github', () => ({
  installToken: async () => 'test-app-token',
  closeCheck: async (...args: any[]) => { patches.push({ url: 'legacy-check', body: args[5] }); },
  createCheckRetrying: async () => ++nextId,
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
  dispatches = []; kv = new Map(); objects = new Map(); queue = []; state = emptyState(); patches = []; failPatch = false;
  env = {
    POOLS: JSON.stringify(config), RELAY_SECRET: 'test-secret', VIEWER_BASE: 'https://ci.test',
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value); } },
    LOGS: { put: async (key: string, body: string) => { objects.set(key, body); } },
    WATCHDOG: { send: async (body: any, options: any) => { queue.push({ body, options }); } },
    BOARD: { idFromName: () => 'board', get: () => ({ fetch: async (input: string) => {
      const url = new URL(input);
      return Response.json(transition(state, config, url.pathname.slice(1), {
        key: url.searchParams.get('key') ?? '', pool: url.searchParams.get('pool') ?? undefined,
        owner: url.searchParams.get('owner') ?? undefined, outcome: url.searchParams.get('outcome') ?? undefined,
        exclude: url.searchParams.getAll('exclude'),
        slot: url.searchParams.get('slot') ?? undefined, next: url.searchParams.get('next') ?? undefined, force: url.searchParams.get('force') ?? undefined,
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
const key = () => kv.get('runkey:abc123:pr-gates')!;
async function call(path: string, logKey = key(), params: Record<string, string> = {}) {
  const url = new URL(`https://ci.test/${path}/${logKey}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const req = new Request(url, { method: 'POST', headers: { 'x-ingest-sig': await hmac(logKey, env.RELAY_SECRET) } });
  return (path === 'started' ? started : done)(req, url, env);
}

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
    const slot = state.slots['abc123:pr-gates'];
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
    kv.set('head:12', 'new-sha');
    await startJob(env, 1, spec, run);
    expect(dispatches).toHaveLength(0);
    expect(patches).toHaveLength(0);
  });
  test('a migrated attempt can be cancelled and rejects a late owner result', async () => {
    await startJob(env, 1, spec, run);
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
    const old = key();
    const put = env.KV.put;
    let fail = true;
    env.KV.put = (async (k: string, value: string, options: any) => {
      if (k === 'runkey:abc123:pr-gates' && value !== old && fail) { fail = false; throw new Error('KV unavailable'); }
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

  test('named check is closed by its exact id, with pool history retained', async () => {
    await startJob(env, 1, spec, run);
    const id = patches[0].url;
    expect((await call('started', key(), { run: 'https://github.com/org/private/actions/runs/123', runner: 'self-1' })).status).toBe(200);
    expect((await call('done', key(), { run: 'https://github.com/org/private/actions/runs/123', result: 'failure' })).status).toBe(200);
    expect(patches.at(-1)?.url).toBe(id);
    expect(patches.at(-1)?.body.conclusion).toBe('failure');
    expect(kv.get('done:abc123:pr-gates')).toBe(key());
    const record = JSON.parse([...objects.values()][0]);
    expect(record).toMatchObject({ pool: 'self', runner: 'self-1', result: 'failure', checkId: nextId });
    expect(state.failures.self).toBeUndefined();
  });
  test('failed GitHub acknowledgement leaves no done marker and watchdog retries the same check', async () => {
    await startJob(env, 1, spec, run);
    await call('started', key(), { run: 'run1' });
    failPatch = true;
    await expect(call('done', key(), { run: 'run1', result: 'success' })).rejects.toThrow('check update failed');
    expect(kv.get('done:abc123:pr-gates')).toBeUndefined();
    failPatch = false;
    await handleWatchdog(env, queue.find((item) => !item.body.kind).body);
    expect(kv.get('done:abc123:pr-gates')).toBe(key());
    expect(dispatches).toHaveLength(1);
  });
  test('a queued job migrates once and stale messages or workflow results cannot affect its replacement', async () => {
    await startJob(env, 1, spec, run);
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
  kv.set('runkey:abc123:pr-gates', legacyKey);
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
  expect(kv.get('done:abc123:pr-gates')).toBe(legacyKey);
});


test('legacy jobs without a reported result still fail at their watchdog deadline', async () => {
  const legacyKey = 'logs/pr-gates/abc123-old';
  kv.set('runkey:abc123:pr-gates', legacyKey);
  await handleWatchdog(env, { ...run, job: spec.id, name: spec.name, repo: spec.repo, key: legacyKey, tries: 0 });
  expect(patches[0].body.conclusion).toBe('failure');
  expect(kv.get('result:abc123:pr-gates')).toBe('failure');
  expect(kv.get('done:abc123:pr-gates')).toBe(legacyKey);
});


test('a rerun finishes the prior acknowledged-by-executor result before replacing its slot', async () => {
  await startJob(env, 1, spec, run);
  const old = key();
  await call('started', old, { run: 'run1' });
  failPatch = true;
  await expect(call('done', old, { run: 'run1', result: 'success' })).rejects.toThrow('check update failed');
  failPatch = false;
  await cancelAttempt(env, old);
  expect(kv.get('done:abc123:pr-gates')).toBe(old);
  expect(patches.at(-1)?.body.conclusion).toBe('success');
  await startJob(env, 1, spec, run, true);
  expect(key()).not.toBe(old);
});
