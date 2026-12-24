import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

async function report(options: { failed?: string; status?: string; reject?: boolean; skipped?: boolean }) {
  const dir = await mkdtemp(join(tmpdir(), 'relay-report-'));
  const calls: { path: string; result: string | null; owner: string | null; skipped: string | null }[] = [];
  const server = Bun.serve({ port: 0, fetch: async (request) => {
    await request.arrayBuffer();
    const url = new URL(request.url);
    calls.push({ path: url.pathname, result: url.searchParams.get('result'), owner: url.searchParams.get('run'), skipped: url.searchParams.get('skipped') });
    return new Response('ok', { status: options.reject && url.pathname.startsWith('/done/') ? 409 : 200 });
  } });
  try {
    await writeFile(join(dir, 'ci.log'), 'test output\n');
    await writeFile(join(dir, 'ci.failed'), options.failed ?? '');
    if (options.skipped) await writeFile(join(dir, 'ci.skipped'), '');
    const child = Bun.spawn([process.execPath, resolve(import.meta.dir, 'finish.ts')], {
      cwd: dir, stdout: 'pipe', stderr: 'pipe', env: {
        PATH: process.env.PATH, JOB: 'pr-gates', SHA: 'abc', LOG_KEY: 'logs/pr-gates/abc-key',
        CI_LOG: join(dir, 'ci.log'), CI_FAILED: join(dir, 'ci.failed'), CI_SKIPPED: join(dir, 'ci.skipped'), RELAY_SECRET: 'test-secret',
        VIEWER_BASE: server.url.toString().replace(/\/$/, ''), CF_ACCESS_CLIENT_ID: 'fixture-id',
        CF_ACCESS_CLIENT_SECRET: 'fixture-secret', RUN_URL: 'https://github.com/org/repo/actions/runs/1/attempts/1',
        JOB_STATUS: options.status ?? 'success',
      },
    });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    return { code, stderr, calls };
  } finally { server.stop(true); await rm(dir, { recursive: true, force: true }); }
}

test('reporter archives output and reports a failing stage to the relay without a GitHub token', async () => {
  const result = await report({ failed: 'test:1\n' });
  expect(result.code).toBe(0);
  expect(result.calls.map((call) => call.path)).toEqual(['/put/logs/pr-gates/abc-key', '/done/logs/pr-gates/abc-key']);
  expect(result.calls[1]).toMatchObject({ result: 'failure', owner: 'https://github.com/org/repo/actions/runs/1/attempts/1' });
});

test('setup failure is reported as failure even if the stage exit file is empty', async () => {
  const result = await report({ status: 'failure' });
  expect(result.code).toBe(0);
  expect(result.calls[1].result).toBe('failure');
});

test('superseded completion is an explicit failure rather than a successful report', async () => {
  const result = await report({ reject: true });
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain('superseded');
});

test('a scope skip still reports success, and tells the relay it was a skip', async () => {
  const result = await report({ skipped: true });
  expect(result.code).toBe(0);
  expect(result.calls[1]).toMatchObject({ result: 'success', skipped: '1' });
  const plain = await report({});
  expect(plain.calls[1].skipped).toBeNull();
});
