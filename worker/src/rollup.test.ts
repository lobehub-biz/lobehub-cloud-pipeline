import { expect, test } from 'bun:test';
import { rollupCandidates } from './rollup';

const at = (iso: string) => Date.parse(iso);

test('a day is rolled up two hours after it ends, newest missing first, three at a time', () => {
  const done = new Set(['2026-12-22']);
  expect(rollupCandidates(at('2026-12-25T01:59:00Z'), done)).toEqual(['2026-12-23', '2026-12-21', '2026-12-20']);
  expect(rollupCandidates(at('2026-12-25T02:00:00Z'), done)).toEqual(['2026-12-24', '2026-12-23', '2026-12-21']);
});

test('nothing older than the 30 days attempts are kept', () => {
  const done = new Set(Array.from({ length: 27 }, (_, i) => new Date(at('2026-12-24T00:00:00Z') - i * 86_400_000).toISOString().slice(0, 10)));
  expect(rollupCandidates(at('2026-12-25T03:00:00Z'), done)).toEqual(['2026-11-27', '2026-11-26']);
});

import type { Env } from './env';
import { poolReport, writeRollups } from './rollup';

/** In-memory R2 and KV with only what rollup.ts calls; counts reads and listings per prefix. */
function fakeEnv() {
  const objects = new Map<string, { body: string; customMetadata?: Record<string, string> }>();
  const kv = new Map<string, string>();
  const calls = { gets: 0, lists: [] as string[] };
  const LOGS = {
    async list({ prefix }: { prefix: string }) {
      calls.lists.push(prefix);
      const found = [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, customMetadata: value.customMetadata }));
      return { objects: found, truncated: false };
    },
    async get(key: string) {
      calls.gets++;
      const object = objects.get(key);
      return object ? { json: async () => JSON.parse(object.body), text: async () => object.body, httpMetadata: { contentType: 'application/json' } } : null;
    },
    async put(key: string, body: string, options?: { customMetadata?: Record<string, string> }) {
      objects.set(key, { body, customMetadata: options?.customMetadata });
    },
  };
  const KV = { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => void kv.set(key, value) };
  // A test seam: the two bindings rollup.ts touches, and the pool order it reads from POOLS.
  const env = { LOGS, KV, POOLS: JSON.stringify([{ id: 'self' }, { id: 'public' }, { id: 'private' }]), PRIVATE_REPO: 'lobehub-biz/lobehub-cloud' } as unknown as Env;
  return { env, objects, calls };
}

const NOW = at('2026-12-25T12:00:00Z');
const DAY2 = at('2026-12-23T09:00:00Z');
const withMeta = (row: Record<string, unknown>) => ({ body: JSON.stringify(row), customMetadata: { row: JSON.stringify(row) } });

test('a day reads its records from the listing; only records without metadata are fetched, their timeout taken from the summary', async () => {
  const { env, objects, calls } = fakeEnv();
  objects.set('attempts/2026-12-23/a.json', withMeta({ job: 'web-build', pool: 'self', result: 'success', createdAt: DAY2 }));
  objects.set('attempts/2026-12-23/b.json', withMeta({ job: 'web-build', pool: 'public', result: 'not-started', createdAt: DAY2 }));
  objects.set('attempts/2026-12-23/c.json', { body: JSON.stringify({ job: 'size-gate', pool: 'self', result: 'failure', createdAt: DAY2, summary: 'No runner picked up the job before the deadline.' }) });

  expect(await writeRollups(env, NOW)).toEqual(['2026-12-24', '2026-12-23', '2026-12-22']);
  expect(calls.gets).toBe(1);

  const listed = calls.lists.length;
  const report = await poolReport(env, '7d', NOW);
  expect(report.totals).toMatchObject({ attempts: 3, timeouts: 1, failovers: 1, successRate: 0.5 });
  expect(report.pending).toEqual([]);
  // Rolled-up days are read from their rollup, not listed again.
  expect(calls.lists.slice(listed).filter((prefix) => prefix === 'attempts/2026-12-23/')).toEqual([]);
});

test('the cleanup works through a day with more older records than one run may read, and still rolls up the days behind it', async () => {
  const { env, objects } = fakeEnv();
  for (let i = 0; i < 450; i++) objects.set(`attempts/2026-12-24/${i}.json`, { body: JSON.stringify({ job: 'pr-scope', pool: 'self', result: 'success', createdAt: at('2026-12-24T08:00:00Z') }) });
  objects.set('attempts/2026-12-23/a.json', withMeta({ job: 'pr-scope', pool: 'public', result: 'success', createdAt: DAY2 }));

  expect(await writeRollups(env, NOW)).toEqual(['2026-12-23', '2026-12-22']);
  const runs = [];
  for (let run = 0; run < 3 && !objects.has('rollups/attempts/2026-12-24.json'); run++) runs.push(await writeRollups(env, NOW));
  expect(runs.flat()).toContain('2026-12-24');
  expect(JSON.parse(objects.get('rollups/attempts/2026-12-24.json')!.body).attempts).toBe(450);
  // Read records keep their body and gain the metadata, so no later run reads them again.
  expect(JSON.parse(objects.get('attempts/2026-12-24/0.json')!.customMetadata!.row)).toEqual({ job: 'pr-scope', pool: 'self', result: 'success', createdAt: at('2026-12-24T08:00:00Z') });
});

test('a rollup written before the current version is rolled again, not read as final', async () => {
  const { env, objects } = fakeEnv();
  objects.set('attempts/2026-12-23/a.json', withMeta({ job: 'web-build', pool: 'public', result: 'success', createdAt: DAY2, startedAt: DAY2, finishedAt: DAY2 + 30_000 }));
  objects.set('rollups/attempts/2026-12-23.json', { body: JSON.stringify({ day: '2026-12-23', attempts: 99, undispatched: 0, pools: {}, jobs: {} }) });

  expect(await writeRollups(env, NOW)).toContain('2026-12-23');
  const rolled = JSON.parse(objects.get('rollups/attempts/2026-12-23.json')!.body);
  expect(rolled.attempts).toBe(1);
  expect(rolled.projects['lobehub-biz/lobehub-cloud'].minutes.public).toBe(2);
});

test('a day with more older records than one request may read is reported as pending, not guessed', async () => {
  const { env, objects } = fakeEnv();
  for (let i = 0; i < 401; i++) objects.set(`attempts/2026-12-21/${i}.json`, { body: JSON.stringify({ job: 'pr-scope', pool: 'self', result: 'success', createdAt: at('2026-12-21T08:00:00Z') }) });
  objects.set('attempts/2026-12-25/x.json', withMeta({ job: 'pr-scope', pool: 'self', result: 'success', createdAt: NOW - 3_600_000 }));

  const report = await poolReport(env, '7d', NOW);
  expect(report.pending).toEqual(['2026-12-21']);
  expect(report.totals.attempts).toBe(1);
});
