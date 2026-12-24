import { expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const workflows = [resolve(import.meta.dir, '../.github/workflows/build.yml')];
if (process.env.CLOUD_RELAY_WORKFLOW_PATH) workflows.push(process.env.CLOUD_RELAY_WORKFLOW_PATH);

for (const path of workflows) {
  const workflow = Bun.YAML.parse(await readFile(path, 'utf8')) as any;
  const step = workflow.jobs.build.steps.find((step: any) => step.name === 'Report');
  const label = path.endsWith('/build.yml') ? 'public' : 'private';

  async function report(status: string, reject = false, reporterExists = false, brokenBun = false) {
    const dir = await mkdtemp(join(tmpdir(), 'relay-early-report-'));
    const calls: { method: string; path: string; result: string | null; owner: string | null; signature: string | null }[] = [];
    const server = Bun.serve({ port: 0, fetch: async (request) => {
      const url = new URL(request.url);
      calls.push({ method: request.method, path: url.pathname, result: url.searchParams.get('result'), owner: url.searchParams.get('run'), signature: request.headers.get('x-ingest-sig') });
      return new Response('ok', { status: reject ? 409 : 200 });
    } });
    try {
      const bin = join(dir, 'bin');
      await mkdir(bin);
      for (const command of ['curl', 'openssl', 'sed']) {
        const executable = Bun.which(command);
        if (!executable) throw new Error(`${command} unavailable`);
        await symlink(executable, join(bin, command));
      }
      await symlink(Bun.which('true')!, join(bin, 'sleep'));
      if (reporterExists) {
        for (const reporter of ['.ci/finish.ts', 'ci/.ci/finish.ts']) {
          await mkdir(resolve(dir, reporter, '..'), { recursive: true });
          await writeFile(join(dir, reporter), "throw new Error('Bun must not be needed for early failure');");
        }
      }
      if (brokenBun) await writeFile(join(bin, 'bun'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const script = step.run.replaceAll('${{ github.workspace }}', dir);
      const child = Bun.spawn(['/bin/bash', '-euo', 'pipefail', '-c', script], { cwd: dir, stdout: 'pipe', stderr: 'pipe', env: {
        PATH: bin, CI_DONE: join(dir, 'ci.done'), CI_LOG: join(dir, 'ci.log'), CI_FAILED: join(dir, 'ci.failed'),
        LOG_KEY: 'logs/pr-gates/abc-key', RELAY_SECRET: 'fixture-secret', JOB_STATUS: status,
        VIEWER_BASE: server.url.toString().replace(/\/$/, ''), CF_ACCESS_CLIENT_ID: 'fixture-id', CF_ACCESS_CLIENT_SECRET: 'fixture-access-secret',
        RUN_URL: 'https://github.com/org/repo/actions/runs/1/attempts/2',
      } });
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
      return { code, stderr, calls };
    } finally { server.stop(true); await rm(dir, { recursive: true, force: true }); }
  }

  test(`${label}: failed checkout closes its owned check without Bun or trusted checkout`, async () => {
    const result = await report('failure');
    expect(result.code).toBe(0);
    expect(result.calls).toEqual([{ method: 'POST', path: '/done/logs/pr-gates/abc-key', result: 'failure', owner: 'https://github.com/org/repo/actions/runs/1/attempts/2', signature: createHmac('sha256', 'fixture-secret').update('logs/pr-gates/abc-key').digest('hex') }]);
  });
  test(`${label}: Bun setup failure still reports when the trusted reporter exists`, async () => {
    const result = await report('failure', false, true);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.result).toBe('failure');
  });
  test(`${label}: a broken normal reporter still completes through the fallback`, async () => {
    const result = await report('failure', false, true, true);
    expect(result.code).toBe(0);
    expect(result.calls[0]?.result).toBe('failure');
  });
  test(`${label}: cancellation during setup reports cancelled`, async () => {
    const result = await report('cancelled');
    expect(result.code).toBe(0);
    expect(result.calls[0]?.result).toBe('cancelled');
  });
  test(`${label}: a missing reporter can never manufacture success`, async () => {
    const result = await report('success');
    expect(result.code).toBe(0);
    expect(result.calls[0]?.result).toBe('failure');
  });
  test(`${label}: a rejected fallback is visible as a failed report`, async () => {
    const result = await report('failure', true);
    expect(result.code).not.toBe(0);
    expect(result.calls.length).toBeGreaterThan(0);
  });
}
