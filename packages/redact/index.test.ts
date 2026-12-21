import { expect, test } from 'bun:test';
import { redact } from './index';

test('drops a SAS query signature but keeps the parameter', () => {
  expect(redact('https://x.blob.core.windows.net/a?sig=AbC123def456Ghi')).toBe(
    'https://x.blob.core.windows.net/a?sig=…',
  );
});

test('keeps the user and host of a connection string', () => {
  expect(redact('postgres://relay:s3cret@db:5432/app')).toBe('postgres://relay:…@db:5432/app');
  expect(redact('postgres://relay:long-enough@db:5432/app')).toContain('@db:5432');
});

test('masks GitHub tokens', () => {
  expect(redact('token ghp_0123456789abcdefghij')).toBe('token gh*_…');
});

test('leaves an ordinary line alone', () => {
  expect(redact('Test Files  1 failed | 137 passed')).toBe('Test Files  1 failed | 137 passed');
});
