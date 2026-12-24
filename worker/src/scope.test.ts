import { afterEach, describe, expect, test } from 'bun:test';
import { changedFiles, nonRuntimeOnly, shouldSkip } from './scope';
const spec = (id: string) => ({ id, repo: 'org/private' });
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
describe('dispatch-time job scope', () => {
  test('workflow-only Cloud PRs keep structural checks but dispatch no app build or test shards', () => {
    const files = ['.github/workflows/relay-build.yml'];
    for (const id of ['web-build', 'size-gate', 'test-packages', 'test-app-1', 'test-app-2', 'check-submodule']) expect(shouldSkip(spec(id), files)).not.toBeNull();
    for (const id of ['pr-gates', 'pr-scope', 'future-unknown-job']) expect(shouldSkip(spec(id), files)).toBeNull();
  });
  test('documentation and instructions are cheap; runtime code, executable scripts and test workflow changes run normally', () => {
    expect(nonRuntimeOnly(['README.md', 'docs/ci.md', 'AGENTS.md', '.agents/skills/pr/SKILL.md'])).toBe(true);
    for (const files of [null, [], ['src/prompt.md'], ['packages/locales/zh-CN/chat.json'], ['.agents/scripts/check.ts'], ['package.json'], ['lobehub'], ['.github/workflows/test.yml'], ['docs/foo.md', 'src/app.ts']]) expect(nonRuntimeOnly(files)).toBe(false);
  });
  test('submodule validation stays on when the gitlink changes', () => {
    expect(shouldSkip(spec('check-submodule'), ['lobehub'])).toBeNull();
    expect(shouldSkip(spec('test-packages'), null)).toBeNull();
  });
  test('rename history and every page are included', async () => {
    const first = Array.from({ length: 100 }, (_, i) => ({ filename: `docs/${i}.md` }));
    let calls = 0;
    globalThis.fetch = (async () => Response.json(++calls === 1 ? first : [{ filename: 'docs/old.md', previous_filename: 'src/old.ts' }])) as typeof fetch;
    const files = await changedFiles('org/private', 1, 'fixture', 101);
    expect(calls).toBe(2);
    expect(nonRuntimeOnly(files)).toBe(false);
    expect(files).toContain('src/old.ts');
  });
  test('unavailable or incomplete file lists never skip tests', async () => {
    globalThis.fetch = (async () => new Response('', { status: 403 })) as typeof fetch;
    expect(await changedFiles('org/private', 1, 'fixture', 1)).toBeNull();
    globalThis.fetch = (async () => Response.json([{ filename: 'README.md' }])) as typeof fetch;
    expect(await changedFiles('org/private', 1, 'fixture', 2)).toBeNull();
  });
});
