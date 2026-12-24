import type { JobSpec } from './env';

/** Unknown paths and incomplete diffs run everything. Executable scripts are never documentation. */
export function nonRuntimeOnly(files: string[] | null): boolean {
  return Boolean(files?.length) && files!.every((path) => path !== '.github/workflows/test.yml' && (
    /^docs\//.test(path) || /^[^/]+\.md$/.test(path) || /^\.agents\/[^/]+\.md$/.test(path)
    || /^\.agents\/(skills|ux)\/.+\.md$/.test(path)
    || /^\.github\/(workflows\/[^/]+\.ya?ml|ISSUE_TEMPLATE\/.+|PULL_REQUEST_TEMPLATE\.md|CODEOWNERS)$/.test(path)
  ));
}
export function shouldSkip(spec: JobSpec, files: string[] | null): string | null {
  if (!files?.length) return null;
  if (spec.id === 'check-submodule' && !files.includes('lobehub')) return 'The PR does not change the submodule.';
  return nonRuntimeOnly(files) && /^(web-build|size-gate|test-packages|test-app-\d+)$/.test(spec.id)
    ? 'Only documentation, instructions or non-test workflow configuration changed; no application inputs changed.' : null;
}
/** Both sides of renames count. A partial list or API failure cannot suppress a test. */
export async function changedFiles(repo: string, pr: number, token: string, expected?: number): Promise<string[] | null> {
  const paths: string[] = [];
  let count = 0;
  try {
    for (let page = 1; page <= 30; page++) {
      const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-cloud-relay' },
      });
      if (!response.ok) return null;
      const files = await response.json() as { filename: string; previous_filename?: string }[];
      count += files.length;
      for (const file of files) { paths.push(file.filename); if (file.previous_filename) paths.push(file.previous_filename); }
      if (files.length < 100 || (expected !== undefined && count === expected)) return expected !== undefined && count !== expected ? null : paths;
    }
  } catch { /* Fail open. */ }
  return null;
}
