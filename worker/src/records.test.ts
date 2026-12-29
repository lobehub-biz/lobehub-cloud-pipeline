import { beforeEach, expect, test } from 'bun:test';

import type { Env } from './env';
import { attemptKeys, prMeta, recordAttempt, rememberPr } from './records';

let env: Env;
let kv: Map<string, string>;
beforeEach(() => {
  kv = new Map();
  env = { PRIVATE_REPO: 'org/private', KV: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); } } } as unknown as Env;
});

test('attempt keys are kept in order, once each, newest twenty', async () => {
  for (let i = 0; i < 22; i++) await recordAttempt(env, 'abc', 'web-build', 'k' + i);
  await recordAttempt(env, 'abc', 'web-build', 'k21');
  const keys = await attemptKeys(env, 'abc', 'web-build');
  expect(keys).toHaveLength(20);
  expect(keys[0]).toBe('k2');
  expect(keys.at(-1)).toBe('k21');
});

test('a job with no record has no attempts', async () => {
  expect(await attemptKeys(env, 'abc', 'nothing')).toEqual([]);
});

test('PR meta round-trips and keeps only what the page shows', async () => {
  await rememberPr(env, 12, { title: 'fix: x', headRef: 'fix/x', author: 'someone' });
  expect(await prMeta(env, 12)).toEqual({ title: 'fix: x', headRef: 'fix/x', author: 'someone' });
  expect(await prMeta(env, 13)).toBeNull();
});
