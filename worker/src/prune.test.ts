import { expect, test } from 'bun:test';
import type { Env } from './env';
import { prune } from './prune';

test('an attempt record ages by the day in its key, even when it was rewritten since', async () => {
  const now = Date.now();
  const day = (ago: number) => new Date(now - ago * 86_400_000).toISOString().slice(0, 10);
  const objects = new Map([
    // Rewritten today (the report backfill adds metadata), but the attempt is 31 days old.
    [`attempts/${day(31)}/old.json`, new Date(now)],
    [`attempts/${day(2)}/new.json`, new Date(now)],
    [`rollups/attempts/${day(31)}.json`, new Date(now)],
    ['logs/web-build/abc-1', new Date(now - 31 * 86_400_000)],
  ]);
  const LOGS = {
    async list({ prefix }: { prefix: string }) {
      return { objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, uploaded]) => ({ key, uploaded })), truncated: false };
    },
    async delete(key: string) {
      objects.delete(key);
    },
  };
  // A test seam: prune touches only the bucket; with every day already rolled up, the rollup step reads nothing.
  const rolled = Array.from({ length: 30 }, (_, i) => [`rollups/attempts/${day(i + 1)}.json`, new Date(now)] as const);
  for (const [key, uploaded] of rolled) objects.set(key, uploaded);
  await prune({ LOGS } as unknown as Env);
  expect([...objects.keys()].filter((key) => !key.startsWith('rollups/attempts/') || key.endsWith(`${day(31)}.json`))).toEqual([`attempts/${day(2)}/new.json`]);
});

test('a failing rollup does not stop expired objects from being deleted', async () => {
  const now = Date.now();
  const objects = new Map([
    [`attempts/${new Date(now - 2 * 86_400_000).toISOString().slice(0, 10)}/legacy.json`, new Date(now)],
    ['logs/web-build/abc-1', new Date(now - 31 * 86_400_000)],
  ]);
  const LOGS = {
    async list({ prefix }: { prefix: string }) {
      return { objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, uploaded]) => ({ key, uploaded })), truncated: false };
    },
    async get() {
      throw new Error('R2 unavailable');
    },
    async put(key: string) {
      objects.set(key, new Date(now));
    },
    async delete(key: string) {
      objects.delete(key);
    },
  };
  const res = await prune({ LOGS } as unknown as Env);
  expect(objects.has('logs/web-build/abc-1')).toBe(false);
  expect(await res.json()).toMatchObject({ deleted: 1, rollupError: 'R2 unavailable' });
});
