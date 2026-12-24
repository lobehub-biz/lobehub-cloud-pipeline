import { expect, test } from 'bun:test';

import { ringSince } from './ring';

// The ring kept two chunks; the first 10 characters of the run already fell out of it.
const ring = [{ offset: 10, text: 'abcdefghij' }, { offset: 20, text: 'klmnop' }];
const total = 26;

test('a positive offset sends what the reader does not hold yet', () => {
  expect(ringSince(ring, total, 0)).toEqual(['abcdefghij', 'klmnop']);
  expect(ringSince(ring, total, 15)).toEqual(['fghij', 'klmnop']);
  expect(ringSince(ring, total, 22)).toEqual(['mnop']);
  expect(ringSince(ring, total, 26)).toEqual([]);
});

test('a negative offset sends only the last characters, across a chunk boundary', () => {
  expect(ringSince(ring, total, -4)).toEqual(['mnop']);
  expect(ringSince(ring, total, -8)).toEqual(['ij', 'klmnop']);
});

test('a tail longer than the ring sends the whole ring', () => {
  expect(ringSince(ring, total, -4096)).toEqual(['abcdefghij', 'klmnop']);
});
