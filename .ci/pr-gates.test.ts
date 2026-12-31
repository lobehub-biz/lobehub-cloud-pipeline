import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Dozens of git processes per case: seconds on a busy machine.
setDefaultTimeout(30_000);
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A clone of a small repository whose `main` moved on after `fix` branched, as in a real run. */
function fixture(options: { movesSubmodule?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-gates-'));
  dirs.push(dir);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const up = join(dir, 'up');
  mkdirSync(up);
  git(up, 'init', '-q', '-b', 'main');
  const link = (digit: string) => git(up, 'update-index', '--add', '--cacheinfo', `160000,${digit.repeat(40)},lobehub`);
  link('1');
  git(up, 'commit', '-q', '-m', 'base');
  const base = git(up, 'rev-parse', 'HEAD');
  git(up, 'checkout', '-q', '-b', 'fix');
  if (options.movesSubmodule) link('2');
  git(up, 'commit', '-q', '--allow-empty', '-m', 'fix');
  git(up, 'checkout', '-q', '-f', 'main');
  link('3');
  git(up, 'commit', '-q', '-m', 'main moved, its submodule too');
  const app = join(dir, 'app');
  git(dir, 'clone', '-q', '--no-local', '-b', 'fix', up, app);

  const bin = join(dir, 'bin');
  const calls = join(dir, 'calls');
  mkdirSync(bin);
  const stub = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  stub('gh', 'printf "%s\\n" "$FILES"');
  stub('curl', 'exit 0');
  // The size gate and the model gate compare with the merge base; the stub needs it to exist too.
  stub('bun', 'case "$*" in *--base*) git merge-base "origin/$BASE" HEAD >/dev/null || exit 1;; esac\n[ -z "${FAIL:-}" ] || case "$*" in *"$FAIL"*) exit 1;; esac');
  // Only the canary fetch leaves the machine; an empty repository stands in for it.
  const canary = join(dir, 'canary');
  git(dir, 'init', '-q', '-b', 'canary', canary);
  git(canary, 'commit', '-q', '--allow-empty', '-m', 'canary');
  return { app, base, bin, calls, canary, git };
}

async function run(box: ReturnType<typeof fixture>, env: Record<string, string>) {
  const child = Bun.spawn(['bash', resolve(import.meta.dir, 'jobs/pr-gates.sh')], { cwd: box.app, stdout: 'pipe', stderr: 'pipe', env: {
    PATH: `${box.bin}:${process.env.PATH}`, BASE: 'main', REPO: 'org/repo', PR: '1', SHA: 'abc', HEAD_REF: 'fix/one',
    VIEWER_BASE: 'https://fixture.invalid', SCOPE_SIG: 'fixture', CF_ACCESS_CLIENT_ID: 'fixture', CF_ACCESS_CLIENT_SECRET: 'fixture',
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `url.file://${box.canary}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/lobehub/lobehub.git',
    GIT_CONFIG_KEY_1: 'uploadpack.allowFilter', GIT_CONFIG_VALUE_1: 'true', ...env,
  } });
  const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
  const calls = existsSync(box.calls) ? readFileSync(box.calls, 'utf8').trim().split('\n') : [];
  return { code, output, calls, failed: [...output.matchAll(/^::error title=(.+)::failed$/gm)].map((match) => match[1]) };
}

test('a branch behind main: the scope is published first, no submodule check, and the clone keeps its merge base', async () => {
  const box = fixture();
  const { code, output, calls, failed } = await run(box, { FILES: 'src/app.ts' });
  expect(failed).toEqual([]);
  expect(code).toBe(0);
  const published = calls.findIndex((call) => call.startsWith('curl') && call.includes('/scope/abc'));
  expect(published).toBeGreaterThan(-1);
  expect(published).toBeLessThan(calls.findIndex((call) => call.startsWith('bun ')));
  expect(output).toContain('Submodule pointer unchanged');
  expect(box.git(box.app, 'rev-parse', '--is-shallow-repository')).toBe('false');
  expect(box.git(box.app, 'merge-base', 'origin/main', 'HEAD')).toBe(box.base);
});

test('a gitlink-only PR to a commit outside canary fails both gates by name and still runs the rest', async () => {
  const { code, calls, failed } = await run(fixture({ movesSubmodule: true }), { FILES: 'lobehub' });
  expect(code).toBe(1);
  expect(failed).toEqual(['PR Scope', 'Submodule on canary']);
  expect(calls.filter((call) => call.startsWith('bun ')).length).toBeGreaterThanOrEqual(7);
});

test('a failing gate in the middle is the only one named', async () => {
  const { code, failed } = await run(fixture(), { FILES: 'src/app.ts', FAIL: 'check:workspace-boundary' });
  expect(code).toBe(1);
  expect(failed).toEqual(['Workspace Package Boundary']);
});
