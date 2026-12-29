import { expect, test } from 'bun:test';

import { logSignature } from './crypto';
import { runLink } from './links';

test('an old log key opens its job on the run page, signed for a week', async () => {
  const now = 1_800_000_000_000;
  const link = await runLink('logs/test-app-1/abc123-1799999-uuid', 'secret', now);
  const exp = Math.floor(now / 1000) + 7 * 86_400;
  expect(link).toBe(`/r/abc123?exp=${exp}&sig=${await logSignature('run/abc123', exp, 'secret')}#job=test-app-1`);
});

test('a key that is not a job log has no run page', async () => {
  expect(await runLink('builds/abc123/dist.tgz', 'secret')).toBeNull();
  expect(await runLink('logs/only-a-job', 'secret')).toBeNull();
});

test('a project log key opens its run under that project', async () => {
  const now = 1_800_000_000_000;
  const link = await runLink('logs/lobehub-cloud/test-app-1/abc123-1799999-uuid', 'secret', now);
  const exp = Math.floor(now / 1000) + 7 * 86_400;
  expect(link).toBe(`/r/lobehub-cloud/abc123?exp=${exp}&sig=${await logSignature('run/lobehub-cloud/abc123', exp, 'secret')}#job=test-app-1`);
});
