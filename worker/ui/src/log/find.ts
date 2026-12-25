import { plain } from '../lib/format';

export type FindOptions = { caseSensitive: boolean; regex: boolean };

/** The query as a global RegExp; `null` for an empty query, `'invalid'` for a broken pattern. */
export function findPattern(query: string, options: FindOptions): RegExp | 'invalid' | null {
  if (!query) return null;
  try {
    return new RegExp(options.regex ? query : query.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'), options.caseSensitive ? 'g' : 'gi');
  } catch {
    return 'invalid';
  }
}

/** Indexes of the lines whose text (without ANSI codes) matches. */
export function findHits(lines: readonly string[], re: RegExp): number[] {
  const hits: number[] = [];
  lines.forEach((line, i) => {
    re.lastIndex = 0;
    if (re.test(plain(line))) hits.push(i);
  });
  return hits;
}
