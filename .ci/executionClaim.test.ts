import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('the real first-step claim sends a hosted runner name with spaces and its execution identity', async () => {
  const workflow = Bun.YAML.parse(await readFile(resolve(import.meta.dir, '../.github/workflows/build.yml'), 'utf8')) as any;
  const firstStep = workflow.jobs.build.steps[0].run as string;
  const claim = firstStep.slice(firstStep.indexOf('curl --fail-with-body'));
  const requests: { method: string; run: string | null; runner: string | null }[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'relay-claim-'));
  const server = Bun.serve({ port: 0, fetch: (request) => {
    const url = new URL(request.url);
    requests.push({ method: request.method, run: url.searchParams.get('run'), runner: url.searchParams.get('runner') });
    return new Response('ok');
  } });
  try {
    const child = Bun.spawn(['bash', '-euc', claim], { stdout: 'pipe', stderr: 'pipe', env: {
      PATH: process.env.PATH, LOG_KEY: 'logs/job/sha-key', RELAY_SECRET: 'fixture',
      CF_ACCESS_CLIENT_ID: 'fixture', CF_ACCESS_CLIENT_SECRET: 'fixture',
      VIEWER_BASE: server.url.toString().replace(/\/$/, ''), GITHUB_REPOSITORY: 'org/repo',
      GITHUB_RUN_ID: '12', GITHUB_RUN_ATTEMPT: '2', RUNNER_NAME: 'GitHub Actions 123', GITHUB_OUTPUT: join(dir, 'output'),
    } });
    const code = await child.exited;
    if (code) throw new Error(await new Response(child.stderr).text());
    expect(requests).toEqual([{ method: 'POST', run: 'https://github.com/org/repo/actions/runs/12/attempts/2', runner: 'GitHub Actions 123' }]);
    expect(await readFile(join(dir, 'output'), 'utf8')).toContain('accepted=true');
  } finally { server.stop(true); await rm(dir, { recursive: true, force: true }); }
});
