import { expect, test } from 'bun:test';
import { findHits, findPattern } from './find';

const lines = ['\u001b[31mFAIL\u001b[0m src/a.test.ts', 'fail (1+1)', 'all good', 'AssertionError: (1+1) failed'];

test('plain text is literal and case-insensitive by default; ANSI codes are not searched', () => {
  const re = findPattern('(1+1)', { caseSensitive: false, regex: false });
  expect(re).toBeInstanceOf(RegExp);
  expect(findHits(lines, re as RegExp)).toEqual([1, 3]);
  expect(findHits(lines, findPattern('fail', { caseSensitive: false, regex: false }) as RegExp)).toEqual([0, 1, 3]);
  expect(findHits(lines, findPattern('31m', { caseSensitive: false, regex: false }) as RegExp)).toEqual([]);
});

test('Aa makes it case-sensitive; .* reads the query as a regular expression', () => {
  expect(findHits(lines, findPattern('FAIL', { caseSensitive: true, regex: false }) as RegExp)).toEqual([0]);
  expect(findHits(lines, findPattern('^a', { caseSensitive: false, regex: true }) as RegExp)).toEqual([2, 3]);
});

test('a broken regular expression is reported, an empty query finds nothing', () => {
  expect(findPattern('(', { caseSensitive: false, regex: true })).toBe('invalid');
  expect(findPattern('', { caseSensitive: false, regex: true })).toBeNull();
});
