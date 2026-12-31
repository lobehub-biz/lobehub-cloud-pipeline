import { describe, expect, test } from 'bun:test';
import { HOSTED_USD_PER_MINUTE, RUNNER_OVERHEAD_MS, mergeDays, rangeOf, summarize, summarizeDay, type AttemptRow } from './poolReport';

const DAY = Date.parse('2026-12-24T00:00:00Z');
const H = 3_600_000;
const row = (over: Partial<AttemptRow>): AttemptRow => ({ job: 'pr-gates', pool: 'self', result: 'success', createdAt: DAY + H, ...over });
const POOLS = ['self', 'public', 'private'];
const range = rangeOf('7d', DAY + 12 * H);

describe('pool report', () => {
  test('hits and shares count attempts that reached a pool; the rest only add to the total', () => {
    const report = summarize([row({}), row({}), row({ pool: 'public' }), row({ pool: undefined, result: 'failure' })], range, POOLS);
    expect(report.totals.attempts).toBe(4);
    expect(report.totals.undispatched).toBe(1);
    expect(report.poolRows.map((p) => [p.pool, p.hits, Number(p.share.toFixed(3))])).toEqual([['self', 2, 0.667], ['public', 1, 0.333], ['private', 0, 0]]);
  });

  test('success rate is success over success and failure; cancelled and not-started do not count', () => {
    const report = summarize([row({}), row({ result: 'failure' }), row({ result: 'cancelled' }), row({ result: 'not-started' }), row({ result: undefined })], range, POOLS);
    expect(report.poolRows[0].successRate).toBe(0.5);
    expect(report.totals.successRate).toBe(0.5);
  });

  test('a timeout is the deadline field, or for older records the watchdog sentence in the summary', () => {
    const report = summarize([
      row({ result: 'failure', deadline: 'no-report' }),
      row({ result: 'failure', summary: 'The runner started but did not report before the deadline.' }),
      row({ pool: 'public', result: 'failure', summary: 'No runner picked up the job before the deadline.' }),
      row({ result: 'failure', summary: 'No pool capacity became available within 15 minutes.' }),
    ], range, POOLS);
    expect(report.poolRows.map((p) => p.timeouts)).toEqual([2, 1, 0]);
    expect(report.totals.timeouts).toBe(3);
  });

  test('not-started counts on the pool it left; failovers are their sum', () => {
    const report = summarize([row({ result: 'not-started' }), row({ pool: 'public', result: 'not-started' }), row({ pool: 'public' })], range, POOLS);
    expect(report.poolRows.map((p) => p.notStarted)).toEqual([1, 1, 0]);
    expect(report.totals.failovers).toBe(2);
  });

  test('queue is dispatch minus creation; run time and its p95 only from attempts that started', () => {
    const runs = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
    const rows = runs.map((s, i) => row({ dispatchedAt: DAY + H + (i % 2 ? 4000 : 2000), startedAt: DAY + 2 * H, finishedAt: DAY + 2 * H + s * 1000 }));
    const report = summarize([...rows, row({ finishedAt: DAY + 5 * H })], range, POOLS);
    const self = report.poolRows[0];
    expect(self.avgQueueMs).toBe(3000);
    expect(self.avgRunMs).toBe(105_000);
    expect(self.p95RunMs).toBe(190_000);
    expect(report.poolRows[1].avgRunMs).toBeNull();
  });

  test('days are UTC calendar days by creation, every day of the range present', () => {
    const report = summarize([row({ createdAt: DAY - 30 * 60_000 }), row({ createdAt: DAY + 30 * 60_000, pool: 'public' })], range, POOLS);
    expect(report.days.map((d) => d.day)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(report.days.at(-2)).toEqual({ day: '2026-12-23', total: 1, hits: { self: 1, public: 0, private: 0 } });
    expect(report.days.at(-1)).toEqual({ day: '2026-12-24', total: 1, hits: { self: 0, public: 1, private: 0 } });
  });

  test('24 hours is a window, not two whole days', () => {
    const now = DAY + 12 * H;
    const report = summarize([row({ createdAt: now - 25 * H }), row({ createdAt: now - 23 * H })], rangeOf('24h', now), POOLS);
    expect(report.totals.attempts).toBe(1);
    expect(report.range.days).toEqual(['2026-12-23', '2026-12-24']);
  });

  test('each job lists its hits per pool with its own rate, timeouts and run time, busiest first', () => {
    const report = summarize([
      row({ job: 'web-build', pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 400_000 }),
      row({ job: 'web-build', pool: 'public', result: 'failure', deadline: 'no-runner' }),
      row({ job: 'web-build' }),
      row({ job: 'size-gate' }),
    ], range, POOLS);
    expect(report.jobs[0]).toEqual({ job: 'web-build', hits: { self: 1, public: 2, private: 0 }, total: 3, successRate: 2 / 3, timeouts: 1, avgRunMs: 400_000 });
    expect(report.jobs[1].job).toBe('size-gate');
  });

  test('a day rolled up and merged reads the same as the raw attempts', () => {
    const rows = [row({}), row({ pool: 'public', result: 'not-started' }), row({ createdAt: DAY - H, result: 'failure', startedAt: DAY - H, finishedAt: DAY - H + 9000 })];
    const merged = mergeDays([summarizeDay('2026-12-23', rows.slice(2)), summarizeDay('2026-12-24', rows.slice(0, 2))], range, POOLS);
    expect(merged).toEqual(summarize(rows, range, POOLS));
  });

  test('minutes add the runner setup and teardown, then round each started attempt up to the minute', () => {
    const report = summarize([
      row({ pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 1 }),
      row({ pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 60_000 - RUNNER_OVERHEAD_MS }),
      row({ pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 60_001 - RUNNER_OVERHEAD_MS }),
      row({ pool: 'public', result: 'failure', deadline: 'no-report', startedAt: DAY + H, finishedAt: DAY + H + 47 * 60_000 }),
      row({ pool: 'public', result: 'not-started', dispatchedAt: DAY + H }),
      row({ pool: 'public', result: 'failure', deadline: 'no-runner', dispatchedAt: DAY + H }),
    ], range, POOLS);
    expect(report.poolRows[1].minutes).toBe(1 + 1 + 2 + 48);
    expect(report.totals.minutes).toBe(52);
    expect(report.poolRows[0].minutes).toBe(0);
    // The run time on the page stays what the job itself took.
    expect(report.poolRows[1].p95RunMs).toBe(47 * 60_000);
  });

  test('a rollup written before minutes existed merges as zero, not NaN', () => {
    const day = summarizeDay('2026-12-24', [row({ startedAt: DAY + H, finishedAt: DAY + H + 30_000 })]);
    const { minutes: _dropped, ...legacy } = day.pools.self;
    const merged = mergeDays([{ ...day, pools: { self: legacy as typeof day.pools.self } }], range, POOLS);
    expect(merged.poolRows[0].minutes).toBe(0);
    expect(merged.totals.minutes).toBe(0);
  });

  test('saved dollars come only from a free pool, at the list rate; an unlisted pool claims none', () => {
    const report = summarize([
      row({ pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 20_000 }),
      row({ pool: 'self', startedAt: DAY + H, finishedAt: DAY + H + 20_000 }),
      row({ pool: 'private', startedAt: DAY + H, finishedAt: DAY + H + 70_000 }),
    ], range, POOLS, { self: 'own', public: 'free', private: 'paid' });
    expect(report.poolRows.map((p) => p.minutes)).toEqual([1, 1, 2]);
    expect(report.poolRows.map((p) => p.savedUsd)).toEqual([0, HOSTED_USD_PER_MINUTE, 0]);
    expect(report.totals.savedUsd).toBe(HOSTED_USD_PER_MINUTE);
    expect(summarize([row({ pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 20_000 })], range, POOLS).totals.savedUsd).toBe(0);
  });

  test('a project is a repository: its minutes and saved dollars come from its own attempts only', () => {
    const report = summarize([
      row({ repo: 'lobehub-biz/lobehub-cloud', pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 20_000 }),
      row({ repo: 'lobehub-biz/lobehub-cloud', pool: 'self', startedAt: DAY + H, finishedAt: DAY + H + 80_000 }),
      row({ repo: 'other-org/other', pool: 'public', startedAt: DAY + H, finishedAt: DAY + H + 20_000 }),
      row({ repo: 'other-org/other', pool: undefined, result: 'failure' }),
    ], range, POOLS, { self: 'own', public: 'free', private: 'paid' });
    expect(report.projects).toEqual([
      { project: 'lobehub-biz/lobehub-cloud', hits: 2, minutes: 3, savedUsd: HOSTED_USD_PER_MINUTE },
      { project: 'other-org/other', hits: 1, minutes: 1, savedUsd: HOSTED_USD_PER_MINUTE },
    ]);
    // A row written before the project was kept is labelled, never guessed into a repository.
    expect(summarize([row({ startedAt: DAY + H, finishedAt: DAY + H + 20_000 })], range, POOLS).projects[0].project).toBe('未知');
  });
});
