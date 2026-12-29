import { beforeEach, expect, test } from 'bun:test';

import type { Env } from './env';
import { runState } from './state';

const SHA = 'abc123';
const PROJECT = { id: 'private', repo: 'org/private' };
const NOW = 1_800_000_000_000;
let kv: Map<string, string>;
let objects: Set<string>;
let env: Env;
const jobs = [
  { id: 'web-build', repo: 'org/private' },
  { id: 'pr-gates', repo: 'org/private', name: 'PR Gates' },
  { id: 'test-app-1', repo: 'org/private', script: 'test-app-shard', args: '1/4' },
  { id: 'test-packages', repo: 'org/private' },
  { id: 'size-gate', repo: 'org/private' },
  { id: 'check-submodule', repo: 'org/private' },
];
const attempt = (job: string, n: number, over: Record<string, unknown> = {}) => {
  const key = `logs/${job}/${SHA}-${n}-uuid`;
  kv.set(`attempt:${key}`, JSON.stringify({ key, job, sha: SHA, pr: 12, createdAt: NOW - 60_000 * (10 - n), tried: [], ...over }));
  return key;
};
const current = (job: string, key: string, result: string) => {
  kv.set(`private:runkey:${SHA}:${job}`, key);
  kv.set(`private:result:${SHA}:${job}`, result);
  const list = JSON.parse(kv.get(`private:attempts:${SHA}:${job}`) ?? '[]');
  kv.set(`private:attempts:${SHA}:${job}`, JSON.stringify([...list, key]));
};

beforeEach(() => {
  kv = new Map([['jobs', JSON.stringify(jobs)], ['private:prmeta:12', JSON.stringify({ title: 'fix: merge meta', headRef: 'fix/meta', author: 'dev' })]]);
  objects = new Set([`builds/${SHA}/dist.tgz`]);
  env = {
    RELAY_SECRET: 'secret', VIEWER_BASE: 'https://ci.test', PRIVATE_REPO: 'org/private',
    KV: { get: async (k: string, type?: string) => { const v = kv.get(k) ?? null; return v && type === 'json' ? JSON.parse(v) : v; } },
    LOGS: { head: async (k: string) => (objects.has(k) ? {} : null) },
    BOARD: { idFromName: () => 'board', get: () => ({ fetch: async () => Response.json({ pools: [{ id: 'self', busy: 6, max: 6 }, { id: 'public', busy: 3, max: 50 }] }) }) },
  } as unknown as Env;

  current('web-build', attempt('web-build', 1, { pool: 'self', dispatchedAt: NOW - 300_000, startedAt: NOW - 280_000, finishedAt: NOW - 10_000, result: 'success' }), 'success');
  const old = attempt('pr-gates', 1, { pool: 'public', startedAt: NOW - 500_000, finishedAt: NOW - 400_000, result: 'failure' });
  current('pr-gates', old, 'failure');
  current('pr-gates', attempt('pr-gates', 2, { pool: 'self', runner: 'mac-mini-03', runUrl: 'https://github.com/run/1', dispatchedAt: NOW - 200_000, startedAt: NOW - 190_000, finishedAt: NOW - 20_000, result: 'failure' }), 'failure');
  current('test-app-1', attempt('test-app-1', 1, { createdAt: NOW - 90_000 }), 'running');
  current('test-packages', attempt('test-packages', 1, { pool: 'public', dispatchedAt: NOW - 30_000, createdAt: NOW - 40_000 }), 'running');
  current('check-submodule', attempt('check-submodule', 1, { pool: 'self', dispatchedAt: NOW - 400_000, finishedAt: NOW - 100_000, result: 'failure', summary: 'No runner picked up the job before the deadline.' }), 'failure');
  const skipped = attempt('size-gate', 1, { pool: 'self', startedAt: NOW - 50_000, finishedAt: NOW - 40_000, result: 'success' });
  current('size-gate', skipped, 'success');
  kv.set(`private:skipped:${SHA}:size-gate`, skipped);
});

test('run meta comes from the PR record', async () => {
  const state = await runState(PROJECT, SHA, env, NOW);
  expect(state.run).toMatchObject({ sha: SHA, pr: 12, title: 'fix: merge meta', headRef: 'fix/meta', author: 'dev' });
});

test('each job says what it is doing, not just its KV result', async () => {
  const byId = Object.fromEntries((await runState(PROJECT, SHA, env, NOW)).jobs.map((job) => [job.id, job]));
  expect(byId['web-build'].result).toBe('success');
  expect(byId['test-app-1']).toMatchObject({ result: 'queued', phase: 'capacity', capacityEndsAt: NOW - 90_000 + 15 * 60_000 });
  expect(byId['test-packages']).toMatchObject({ result: 'queued', phase: 'claim', pool: 'public', graceEndsAt: NOW - 30_000 + 5 * 60_000 });
  expect(byId['size-gate'].result).toBe('skipped');
  expect(byId['check-submodule']).toMatchObject({ result: 'failure', note: 'No runner picked up the job before the deadline.', started: false });
  expect(byId['pr-gates']).toMatchObject({ name: 'PR Gates', result: 'failure', attempt: 2, pool: 'self', runner: 'mac-mini-03', runUrl: 'https://github.com/run/1' });
  expect(byId['pr-gates'].attempts.map((a) => a.result)).toEqual(['failure', 'failure']);
});

test('only unfinished jobs get a live stream, and links are signed for a week', async () => {
  const byId = Object.fromEntries((await runState(PROJECT, SHA, env, NOW)).jobs.map((job) => [job.id, job]));
  expect(byId['web-build'].watchUrl).toBeUndefined();
  expect(byId['test-packages'].watchUrl).toStartWith('/watch/logs/test-packages/');
  expect(byId['pr-gates'].logUrl).toMatch(/^\/log\/private\/abc123\/pr-gates\?exp=(\d+)&sig=[0-9a-f]{64}$/);
  const exp = Number(/exp=(\d+)/.exec(byId['pr-gates'].logUrl)![1]);
  expect(exp).toBe(Math.floor(NOW / 1000) + 7 * 86_400);
});

test('finished attempts link their gzip archive, the live one does not', async () => {
  const byId = Object.fromEntries((await runState(PROJECT, SHA, env, NOW)).jobs.map((job) => [job.id, job]));
  expect(byId['pr-gates'].archiveUrl).toStartWith('/a/logs/pr-gates/abc123-2-uuid?exp=');
  expect(byId['pr-gates'].attempts[0].archiveUrl).toStartWith('/a/logs/pr-gates/abc123-1-uuid?exp=');
  expect(byId['test-packages'].archiveUrl).toBeUndefined();
});

test('a finished web build links its bundle when the bundle exists', async () => {
  const byId = Object.fromEntries((await runState(PROJECT, SHA, env, NOW)).jobs.map((job) => [job.id, job]));
  expect(byId['web-build'].artifactUrl).toStartWith('/a/builds/abc123/dist.tgz?exp=');
  objects.clear();
  const again = Object.fromEntries((await runState(PROJECT, SHA, env, NOW)).jobs.map((job) => [job.id, job]));
  expect(again['web-build'].artifactUrl).toBeUndefined();
});

test('pool occupancy rides along for the queued explanation', async () => {
  expect((await runState(PROJECT, SHA, env, NOW)).pools).toEqual([{ id: 'self', busy: 6, max: 6 }, { id: 'public', busy: 3, max: 50 }]);
});
