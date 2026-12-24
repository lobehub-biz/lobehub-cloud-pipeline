import { expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
const { targetFor, related, cancelRuns } = require('./cancel-pr.cjs');
const repo = 'org/private';
const target = { sourceRepo: repo, pr: 12 };
const native = (id: number, pr = 12, event = 'pull_request') => ({ id, event, status: 'in_progress', pull_requests: [{ number: pr }] });
test('only the closed PR is cancelled, never main releases, another repo/PR or the cancel workflow', () => {
  expect(related(native(1), target, repo, 99)).toBe(true);
  expect(related(native(1, 13), target, repo, 99)).toBe(false);
  expect(related(native(1, 12, 'push'), target, repo, 99)).toBe(false);
  expect(related(native(1), { sourceRepo: 'org/other', pr: 12 }, repo, 99)).toBe(false);
  expect(related({ ...native(1), name: 'Cancel closed PR CI' }, target, repo, 99)).toBe(false);
  expect(related(native(99), target, repo, 99)).toBe(false);
  expect(related({ id: 1, event: 'repository_dispatch', status: 'queued', display_title: 'relay org/private pr=12 sha=abc job=web-build' }, target, repo, 99)).toBe(true);
  expect(related({ id: 1, event: 'repository_dispatch', status: 'queued', display_title: 'relay org/private pr=123 sha=abc job=web-build' }, target, repo, 99)).toBe(false);
});
test('a signed cross-repo cancellation is bound to repo, source PR, SHA and time', () => {
  const payload = { sourceRepo: 'org/source', pr: 12, sha: 'a'.repeat(40), ts: '1000', sig: '' };
  payload.sig = createHmac('sha256', 'fixture').update(`cancel.${repo}.${payload.sourceRepo}.12.${payload.sha}.1000`).digest('hex');
  const event = { action: 'cancel-pr', client_payload: payload };
  expect(targetFor(event, 'repository_dispatch', repo, 'fixture', 1000)).toMatchObject({ sourceRepo: 'org/source', pr: 12 });
  expect(() => targetFor(event, 'repository_dispatch', 'org/other', 'fixture', 1000)).toThrow('signature');
  expect(() => targetFor(event, 'repository_dispatch', repo, 'fixture', 999999)).toThrow('stale');
  expect(() => targetFor({ ...event, client_payload: { ...payload, pr: 13 } }, 'repository_dispatch', repo, 'fixture', 1000)).toThrow('signature');
});
test('all pages are read before cancelling; multiple active statuses deduplicate the same run', async () => {
  const requests: string[] = [];
  const cancelled: number[] = [];
  const request = async (value: string, options: any) => {
    const url = new URL(value);
    if (options.method === 'POST') { cancelled.push(Number(url.pathname.split('/').at(-2))); return new Response('', { status: 202 }); }
    expect(cancelled).toHaveLength(0);
    requests.push(value);
    const active = url.searchParams.get('status') === 'in_progress';
    const page = url.searchParams.get('page');
    return Response.json({ workflow_runs: active ? page === '1' ? Array.from({ length: 100 }, (_, i) => native(i + 1)) : [native(101)] : [] });
  };
  expect(await cancelRuns({ repo, target, ownRun: 999, token: 'fixture', request, isClosed: async () => true, log: () => {} })).toBe(101);
  expect(cancelled).toHaveLength(101);
  expect(requests.some((url) => url.includes('page=2'))).toBe(true);
});


test('a delayed cancellation stops without touching runs when the source PR has reopened', async () => {
  let calls = 0;
  const request = async () => { calls++; return Response.json({ workflow_runs: [native(1)] }); };
  expect(await cancelRuns({ repo, target, ownRun: 999, token: 'fixture', request, isClosed: async () => false })).toBe(0);
  expect(calls).toBe(0);
});

test('reopening between the list and cancel request protects the newly open generation', async () => {
  let checks = 0;
  let posts = 0;
  const request = async (_: string, options: any) => {
    if (options.method === 'POST') posts++;
    return Response.json({ workflow_runs: [native(1)] });
  };
  expect(await cancelRuns({ repo, target, ownRun: 999, token: 'fixture', request, isClosed: async () => ++checks === 1 })).toBe(0);
  expect(posts).toBe(0);
});
