import { afterEach, expect, test } from 'bun:test';
import { recoverCheck } from './checkCreation';
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const options = { repo: 'org/private', sha: 'sha', name: 'PR Gates', externalId: 'stable-attempt', appId: '123', token: 'fixture' };
test('a successful create whose following persistence was lost is recovered without creating again', async () => {
  let created = 0;
  globalThis.fetch = (async () => Response.json({ check_runs: [
    { id: 17, external_id: 'stable-attempt', app: { id: 123 } },
    { id: 18, external_id: 'stable-attempt', app: { id: 999 } },
  ] })) as typeof fetch;
  const id = await recoverCheck(options, async () => ++created);
  expect(id).toBe(17);
  expect(created).toBe(0);
});
test('a missing check is created, but an unavailable lookup never guesses it is absent', async () => {
  let created = 0;
  globalThis.fetch = (async () => Response.json({ check_runs: [] })) as typeof fetch;
  expect(await recoverCheck(options, async () => ++created)).toBe(1);
  globalThis.fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
  await expect(recoverCheck(options, async () => ++created)).rejects.toThrow('lookup failed');
  expect(created).toBe(1);
});
