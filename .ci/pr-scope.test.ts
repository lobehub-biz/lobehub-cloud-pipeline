import { expect, test } from 'bun:test';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('AGENTS.md-only PR is instruction scope, not an invalid gitlink-only PR', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ci-scope-'));
  try {
    await writeFile(join(dir, 'gh'), '#!/bin/sh\nprintf "AGENTS.md\\n"\n');
    await writeFile(join(dir, 'curl'), '#!/bin/sh\nexit 0\n');
    await chmod(join(dir, 'gh'), 0o755); await chmod(join(dir, 'curl'), 0o755);
    const child = Bun.spawn(['bash', resolve(import.meta.dir, 'jobs/pr-scope.sh')], { stdout: 'pipe', stderr: 'pipe', env: {
      PATH: `${dir}:${process.env.PATH}`, REPO: 'org/repo', PR: '1', SHA: 'abc', HEAD_REF: 'fix/instructions',
      VIEWER_BASE: 'https://fixture.invalid', SCOPE_SIG: 'fixture', CF_ACCESS_CLIENT_ID: 'fixture', CF_ACCESS_CLIENT_SECRET: 'fixture',
    } });
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    expect(code).toBe(0);
    expect(output).toContain('instruction-only PR');
    expect(output).not.toContain('only moves the lobehub gitlink');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
