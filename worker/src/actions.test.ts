import { beforeEach, expect, test } from 'bun:test';

import { logSignature } from './crypto';
import type { Env } from './env';
import { cancel, rerun, type ActionDeps } from './actions';

const SHA = 'abc123';
let kv: Map<string, string>;
let env: Env;
let started: string[];
let cancelled: string[];
let closedRooms: string[];
let deps: ActionDeps;
const jobs = ['pr-gates', 'web-build', 'test-app-1'].map((id) => ({ id, repo: 'org/private' }));

beforeEach(() => {
  started = []; cancelled = []; closedRooms = [];
  kv = new Map([['jobs', JSON.stringify(jobs)], ['private:installation', '7'],
    [`private:runkey:${SHA}:pr-gates`, 'k-gates'], [`private:result:${SHA}:pr-gates`, 'failure'],
    [`private:runkey:${SHA}:web-build`, 'k-build'], [`private:result:${SHA}:web-build`, 'running'],
    [`private:runkey:${SHA}:test-app-1`, 'k-test'], [`private:result:${SHA}:test-app-1`, 'success']]);
  env = { RELAY_SECRET: 'secret', PRIVATE_REPO: 'org/private',
    KV: { get: async (k: string, type?: string) => { const v = kv.get(k) ?? null; return v && type === 'json' ? JSON.parse(v) : v; }, put: async (k: string, v: string) => { kv.set(k, v); } },
  } as unknown as Env;
  deps = {
    startJob: async (_e, _i, spec) => { started.push(spec.id); },
    cancelAttempt: async (_e, key) => { cancelled.push(key); return true; },
    closeRoom: async (_e, key) => { closedRooms.push(key); },
    installToken: async () => 'token',
    pullFor: async () => ({ number: 12, title: 't', author: 'a', base: 'main', baseSha: 'b', headRef: 'h' }),
  };
});

const signed = async (path: string) => {
  const exp = Math.floor(Date.now() / 1000) + 60;
  return new URL(`https://ci.test${path}${path.includes('?') ? '&' : '?'}exp=${exp}&sig=${await logSignature(`run/${SHA}`, exp, 'secret')}`);
};
const post = (url: URL) => new Request(url, { method: 'POST' });

test('mode=job reruns that one job and reports what it interrupted', async () => {
  const url = await signed(`/rerun/${SHA}?mode=job&job=web-build`);
  const res = await rerun(url, post(url), env, deps);
  expect(await res.json()).toEqual({ started: 1, cancelled: 1 });
  expect(started).toEqual(['web-build']);
  expect(cancelled).toEqual(['k-build']);
});

test('mode=job for a job the run does not have is a 404', async () => {
  const url = await signed(`/rerun/${SHA}?mode=job&job=nope`);
  expect((await rerun(url, post(url), env, deps)).status).toBe(404);
  expect(started).toEqual([]);
});

test('mode=failed still reruns only failures, mode=all reruns everything', async () => {
  let url = await signed(`/rerun/${SHA}?mode=failed`);
  expect(await (await rerun(url, post(url), env, deps)).json()).toEqual({ started: 1, cancelled: 0 });
  started = [];
  url = await signed(`/rerun/${SHA}?mode=all`);
  expect(await (await rerun(url, post(url), env, deps)).json()).toEqual({ started: 3, cancelled: 1 });
  expect(started).toEqual(['pr-gates', 'web-build', 'test-app-1']);
});

test('cancel stops only unfinished jobs', async () => {
  const url = await signed(`/cancel/${SHA}?job=all`);
  expect(await (await cancel(url, post(url), env, deps)).json()).toEqual({ cancelled: 1 });
  expect(cancelled).toEqual(['k-build']);
  expect(closedRooms).toEqual(['k-build']);
  cancelled = [];
  const one = await signed(`/cancel/${SHA}?job=pr-gates`);
  expect(await (await cancel(one, post(one), env, deps)).json()).toEqual({ cancelled: 0 });
  expect(cancelled).toEqual([]);
});

test('actions without a signature or Access session are refused', async () => {
  const url = new URL(`https://ci.test/cancel/${SHA}?job=all`);
  expect((await cancel(url, post(url), env, deps)).status).toBe(403);
  expect((await rerun(new URL(`https://ci.test/rerun/${SHA}?mode=all`), post(url), env, deps)).status).toBe(403);
  expect(cancelled).toEqual([]);
  expect(started).toEqual([]);
});
