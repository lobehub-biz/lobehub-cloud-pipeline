import { describe, expect, test } from 'bun:test';

import { parseLog } from './parse';

const shard = [
  '===== install @ 2026-12-24T12:01:03+00:00 =====',
  'Done in 41.2s',
  '===== install exit 0 =====',
  '',
  '===== test-app-shard @ 2026-12-24T12:01:45+00:00 =====',
  'related to this change: 37 file(s)',
  ' ✓ src/store/chat/action.test.ts (48 tests) 812ms',
  ' ❯ src/services/session/client.test.ts (12 tests | 1 failed) 233ms',
  '   × SessionService > updateSessionConfig > should merge meta 18ms',
  '',
  ' FAIL  src/services/session/client.test.ts > SessionService > updateSessionConfig > should merge meta',
  "AssertionError: expected { title: 'a' } to deeply equal { title: 'b' }",
  '',
  ' ❯ src/services/session/client.test.ts:142:31',
  '',
  ' Test Files  1 failed | 36 passed (37)',
  '      Tests  1 failed | 611 passed (612)',
  '===== test-app-shard exit 1 =====',
].join('\n');

describe('parseLog', () => {
  test('reads exec.sh step markers with exit codes and start times', () => {
    const { steps } = parseLog(shard);
    expect(steps.map((s) => [s.name, s.start, s.end, s.exit])).toEqual([
      ['install', 0, 2, 0],
      ['test-app-shard', 4, 17, 1],
    ]);
    expect(steps[1].startedAt).toBe('2026-12-24T12:01:45+00:00');
  });

  test('marks vitest errors only inside the failed step', () => {
    const { errors } = parseLog(shard);
    expect(errors.map((e) => e.line)).toEqual([8, 10, 11]);
    expect(errors.every((e) => e.source === 'vitest')).toBe(true);
  });

  test('excerpt starts one line before the first error and stops at the step end', () => {
    const { excerpt } = parseLog(shard);
    expect(excerpt).toEqual({ start: 7, end: 16 });
  });

  test('vitest reason names the first failing test and the failed count', () => {
    expect(parseLog(shard).reason).toEqual({ kind: 'vitest', failed: 1, first: 'SessionService › updateSessionConfig › should merge meta' });
  });

  test('a step that exits 0 never yields errors, even with FAIL in its output', () => {
    const log = ['===== lint @ 2026-12-24T12:00:00+00:00 =====', ' FAIL  this is a fixture string', 'error TS2322: fixture', '===== lint exit 0 ====='].join('\n');
    const parsed = parseLog(log);
    expect(parsed.errors).toEqual([]);
    expect(parsed.excerpt).toBeNull();
    expect(parsed.reason).toBeNull();
  });

  test('tsc errors and their count', () => {
    const log = ['===== web-build @ 2026-12-24T12:00:00+00:00 =====', 'src/a.ts(12,3): error TS2322: Type string is not assignable to type number.', 'src/b.ts(4,1): error TS2304: Cannot find name x.', '===== web-build exit 2 ====='].join('\n');
    const parsed = parseLog(log);
    expect(parsed.errors.map((e) => [e.line, e.source])).toEqual([[1, 'tsc'], [2, 'tsc']]);
    expect(parsed.reason).toEqual({ kind: 'tsc', failed: 2, first: 'src/a.ts(12,3)' });
  });

  test('pr-gates sub-steps: the failing gate is named and excerpted from its header', () => {
    const log = [
      '===== pr-gates @ 2026-12-24T12:00:00+00:00 =====',
      '',
      '--- File Size Gate',
      'ok',
      '',
      '--- Model PG Tests',
      'src/database/models/agentCronJob.ts changed, but no getTestCloudDB() test covers it',
      '::error title=Model PG Tests::failed',
      '',
      '--- Workspace Package Boundary',
      'ok',
      '===== pr-gates exit 1 =====',
    ].join('\n');
    const parsed = parseLog(log);
    const gates = parsed.steps.filter((s) => s.parent === 0);
    expect(gates.map((s) => [s.name, s.start, s.end, s.exit])).toEqual([
      ['File Size Gate', 2, 4, 0],
      ['Model PG Tests', 5, 8, 1],
      ['Workspace Package Boundary', 9, 10, 0],
    ]);
    expect(parsed.errors.map((e) => [e.line, e.source])).toEqual([[7, 'actions']]);
    expect(parsed.excerpt).toEqual({ start: 5, end: 7 });
    expect(parsed.reason).toEqual({ kind: 'gate', names: ['Model PG Tests'] });
  });

  test('a failed step without a recognised error falls back to its last 20 lines', () => {
    const body = Array.from({ length: 30 }, (_, i) => 'line ' + i);
    const log = ['===== web-build @ 2026-12-24T12:00:00+00:00 =====', ...body, '===== web-build exit 137 ====='].join('\n');
    const parsed = parseLog(log);
    expect(parsed.errors).toEqual([]);
    expect(parsed.excerpt).toEqual({ start: 11, end: 30 });
    expect(parsed.reason).toEqual({ kind: 'exit', step: 'web-build', exit: 137 });
  });

  test('a log without markers is scanned only when the caller says the job failed', () => {
    const log = ['starting', 'npm ERR! code ELIFECYCLE', 'done'].join('\n');
    expect(parseLog(log).errors).toEqual([]);
    expect(parseLog(log, { failed: true }).errors.map((e) => [e.line, e.source])).toEqual([[1, 'generic']]);
  });

  test('works when shipped to the browser as its own source text', () => {
    const shipped = new Function('return ' + parseLog.toString())() as typeof parseLog;
    expect(shipped(shard).reason).toEqual(parseLog(shard).reason);
  });

  test('ANSI colour codes do not hide a match, and carriage returns keep the last segment', () => {
    const log = ['===== t @ 2026-12-24T12:00:00+00:00 =====', 'Progress 10%\rProgress 100%', '\u001b[31m FAIL \u001b[39m src/x.test.ts > a > b', '===== t exit 1 ====='].join('\n');
    const parsed = parseLog(log);
    expect(parsed.lines[1]).toBe('Progress 100%');
    expect(parsed.errors.map((e) => e.line)).toEqual([2]);
    expect(parsed.reason).toEqual({ kind: 'vitest', failed: 1, first: 'a › b' });
  });
});
