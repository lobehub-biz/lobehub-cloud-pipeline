import { expect, test } from 'bun:test';
import { TOKEN_USES } from './dev/tokenUses';

/**
 * The Token page lists every token with its use. A `.stylex.ts` file cannot run outside the StyleX
 * compiler, so the groups and names are read from its source.
 */
const source = await Bun.file(new URL('./tokens.stylex.ts', import.meta.url)).text();

function declared(): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const match of source.matchAll(/export const (\w+) = stylex\.defineVars\(\{([\s\S]*?)\n\}\);/g)) {
    groups[match[1]] = [...match[2].matchAll(/^\s+(\w+):/gm)].map((key) => key[1]);
  }
  return groups;
}

test('every token has a use on the Token page, and every use names a token', () => {
  const tokens = declared();
  expect(Object.keys(tokens).length).toBeGreaterThan(0);
  const listed = Object.fromEntries(Object.entries(TOKEN_USES).map(([group, uses]) => [group, Object.keys(uses)]));
  expect(listed).toEqual(tokens);
});
