import { pools, poolBilling, type Env } from './env';
import { mergeDays, rangeOf, summarize, summarizeDay, timedOut, utcDay, type AttemptRow, type DaySummary } from './poolReport';
import type { PoolReport, RangeKey } from './reportTypes';
import type { Attempt } from './scheduling';

/**
 * Where the pool report's numbers come from. Each attempt record carries its report fields as R2
 * custom metadata, so a day's attempts read in one listing instead of one request per object.
 * Records written before that need a read each, capped per request by READ_BUDGET; a day that
 * would exceed it is reported as pending instead. A finished day is written once to
 * `rollups/attempts/YYYY-MM-DD.json` by the daily prune and read from there afterwards.
 */
const DAY_MS = 86_400_000;
/**
 * Bumped when a day summary gains a field or counts one differently: an older rollup is ignored and
 * re-rolled by the prune.
 */
const ROLLUP_VERSION = '3';
/** A day is final two hours after it ends: longer than a 15-minute capacity wait plus the 47-minute deadline. */
const SETTLE_MS = 2 * 3_600_000;
const RETENTION_MS = 30 * DAY_MS;
const ROLLUPS_PER_RUN = 3;
/** Object reads one request may spend on records without metadata. The platform's subrequest cap is higher; this keeps headroom. */
const READ_BUDGET = 400;
const CACHE_SECONDS = 300;
const ROLLUP_PREFIX = 'rollups/attempts/';

/** The report fields of an attempt, small enough for R2 custom metadata (2 KB). */
export function reportRow(attempt: Attempt): AttemptRow {
  const { repo, job, pool, result, createdAt, dispatchedAt, startedAt, finishedAt, deadline } = attempt;
  return { repo, job, pool, result, createdAt, dispatchedAt, startedAt, finishedAt, deadline };
}

type Budget = { reads: number };

/** Records written before `repo` was kept belong to the repository this relay served then. */
const withRepo = (row: AttemptRow, env: Env): AttemptRow => (row.repo ? row : { ...row, repo: env.PRIVATE_REPO });

/** An older record's row: it says "timed out" only in its summary, so keep the flag and drop the text. */
function legacyRow(record: Attempt): AttemptRow {
  return { ...reportRow(record), deadline: record.deadline ?? (timedOut(record) ? 'no-report' : undefined) };
}

/**
 * Writes the report row onto older records as metadata, one read and one write each, so later
 * runs list them instead of reading them. This is how a day too large for one run gets done.
 */
async function backfill(env: Env, keys: string[], budget: Budget) {
  budget.reads -= keys.length * 2;
  await Promise.all(keys.map(async (key) => {
    const object = await env.LOGS.get(key);
    if (!object) return;
    const body = await object.text();
    await env.LOGS.put(key, body, { httpMetadata: object.httpMetadata, customMetadata: { row: JSON.stringify(legacyRow(JSON.parse(body) as Attempt)) } });
  }));
}

/**
 * A day's attempts, or null when reading the older ones would overrun the budget. With `migrate`
 * (the daily cleanup), an over-budget day spends the budget on `backfill` instead.
 */
async function dayRows(env: Env, day: string, budget: Budget, migrate = false): Promise<AttemptRow[] | null> {
  const rows: AttemptRow[] = [];
  const legacy: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.LOGS.list({ prefix: `attempts/${day}/`, cursor, limit: 1000, include: ['customMetadata'] });
    for (const object of page.objects) {
      const meta = object.customMetadata?.row;
      if (meta) rows.push(withRepo(JSON.parse(meta) as AttemptRow, env));
      else legacy.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (legacy.length > budget.reads) {
    if (migrate) await backfill(env, legacy.slice(0, Math.floor(budget.reads / 2)), budget);
    return null;
  }
  budget.reads -= legacy.length;
  const records = await Promise.all(legacy.map((key) => env.LOGS.get(key).then((object) => object?.json<Attempt>())));
  for (const record of records) if (record) rows.push(withRepo(legacyRow(record), env));
  return rows;
}

/** Finished, still-retained days without a rollup, newest first, at most three. */
export function rollupCandidates(now: number, done: Set<string>): string[] {
  const out: string[] = [];
  for (let start = Date.parse(utcDay(now - DAY_MS)); start >= now - RETENTION_MS && out.length < ROLLUPS_PER_RUN; start -= DAY_MS) {
    const day = utcDay(start);
    if (start + DAY_MS + SETTLE_MS <= now && !done.has(day)) out.push(day);
  }
  return out;
}

async function rolledUp(env: Env): Promise<Set<string>> {
  // A rollup written before the current version has no `v` metadata and is rolled again.
  const page = await env.LOGS.list({ prefix: ROLLUP_PREFIX, limit: 1000, include: ['customMetadata'] });
  return new Set(page.objects.filter((object) => object.customMetadata?.v === ROLLUP_VERSION).map((object) => object.key.slice(ROLLUP_PREFIX.length, -'.json'.length)));
}

/** Called by the daily prune: writes the missing rollups it can afford, and moves the rest closer. */
export async function writeRollups(env: Env, now = Date.now()) {
  const budget: Budget = { reads: READ_BUDGET };
  const written: string[] = [];
  for (const day of rollupCandidates(now, await rolledUp(env))) {
    const rows = await dayRows(env, day, budget, true);
    if (!rows) continue;
    await env.LOGS.put(`${ROLLUP_PREFIX}${day}.json`, JSON.stringify(summarizeDay(day, rows)), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { v: ROLLUP_VERSION },
    });
    written.push(day);
  }
  return written;
}

/** `/pools/state`: rollups for finished days, the rest read live; cached for five minutes. */
export async function poolReport(env: Env, key: RangeKey, now = Date.now()): Promise<PoolReport> {
  const cacheKey = `pools-report:${key}`;
  const cached = await env.KV.get(cacheKey);
  if (cached) return JSON.parse(cached) as PoolReport;

  const range = rangeOf(key, now);
  const config = pools(env);
  const order = config.map((pool) => pool.id);
  const billing = Object.fromEntries(config.map((pool) => [pool.id, poolBilling(pool)]));
  const budget: Budget = { reads: READ_BUDGET };
  const pending: string[] = [];
  let report: PoolReport;

  if (key === '24h') {
    // A sliding window cuts through days, so it needs the attempts themselves, not day totals.
    const rows: AttemptRow[] = [];
    for (const day of range.days) {
      const read = await dayRows(env, day, budget);
      if (read) rows.push(...read);
      else pending.push(day);
    }
    report = summarize(rows, range, order, billing);
  } else {
    const done = await rolledUp(env);
    const summaries: DaySummary[] = [];
    for (const day of range.days) {
      if (done.has(day)) {
        const object = await env.LOGS.get(`${ROLLUP_PREFIX}${day}.json`);
        if (object) {
          summaries.push(await object.json<DaySummary>());
          continue;
        }
      }
      const rows = await dayRows(env, day, budget);
      if (rows) summaries.push(summarizeDay(day, rows));
      else pending.push(day);
    }
    report = mergeDays(summaries, range, order, billing);
  }

  report.pending = pending;
  await env.KV.put(cacheKey, JSON.stringify(report), { expirationTtl: CACHE_SECONDS });
  return report;
}
