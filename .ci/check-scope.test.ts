import { expect, test } from 'bun:test';
const { needsChecks } = require('./check-scope.cjs');
test('pipeline docs skip dependency installation while all executable and CI inputs run tests', () => {
  expect(needsChecks(['README.md', 'docs/ci.md'])).toBe(false);
  for (const path of ['worker/src/index.ts', '.ci/cancel-pr.cjs', '.github/workflows/build.yml', '.github/workflows/check.yml', 'package.json', 'bun.lock', 'worker/wrangler.toml']) expect(needsChecks([path])).toBe(true);
  expect(needsChecks(null)).toBe(true);
  expect(needsChecks([])).toBe(true);
});
