import { expect, test } from 'bun:test';

import type { Env } from './env';
import { logFeed } from './logfeed';

const PROJECT = { id: 'private', repo: 'org/private' };

const gz = async (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();

test('a tail says how many lines it skipped, so line numbers match the whole log', async () => {
  const body = await gz(['a', 'b', 'c', 'd', 'e'].join('\n') + '\n');
  const env = {
    KV: { get: async (k: string) => (k === 'private:runkey:abc:job' ? 'logs/job/abc-1' : null) },
    LOGS: { get: async () => ({ body: new Response(body).body }) },
  } as unknown as Env;
  const res = await logFeed(PROJECT, 'abc', 'job', 2, env);
  expect(await res.text()).toBe('d\ne\n');
  expect(res.headers.get('x-line-offset')).toBe('3');
  const whole = await logFeed(PROJECT, 'abc', 'job', null, env);
  expect(whole.headers.get('x-line-offset')).toBe('0');
});

test('a running log passes on where the ring starts', async () => {
  const env = {
    KV: { get: async (k: string) => (k === 'private:runkey:abc:job' ? 'logs/job/abc-1' : null) },
    LOGS: { get: async () => null },
    ROOMS: { idFromName: () => 'room', get: () => ({ fetch: async () => new Response('tail\n', { headers: { 'x-ring-start': '4096' } }) }) },
  } as unknown as Env;
  const res = await logFeed(PROJECT, 'abc', 'job', null, env);
  expect(res.headers.get('x-ring-start')).toBe('4096');
  expect(await res.text()).toBe('tail\n');
});

test('a finished attempt with no output says why, instead of "still queued"', async () => {
  const env = {
    KV: { get: async (k: string) => (k === 'private:runkey:abc:job' ? 'logs/job/abc-1' : k === 'attempt:logs/job/abc-1' ? JSON.stringify({ finishedAt: 1, result: 'failure', summary: 'No runner picked up the job before the deadline.' }) : null) },
    LOGS: { get: async () => null },
    ROOMS: { idFromName: () => 'room', get: () => ({ fetch: async () => new Response('') }) },
  } as unknown as Env;
  const text = await (await logFeed(PROJECT, 'abc', 'job', null, env)).text();
  expect(text).toContain('No runner picked up the job before the deadline.');
  expect(text).not.toContain('still queued');
});
