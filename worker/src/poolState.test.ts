import { describe, expect, test } from 'bun:test';
import type { Pool } from './env';
import { emptyState, LEASE_MS, rankPools, transition } from './poolState';
const config: Pool[] = [
  { id: 'self', repo: 'org/private', weight: 12, max: 2, runsOn: ['self-hosted'] },
  { id: 'public', repo: 'org/public', weight: 9, max: 2, runsOn: ['ubuntu-latest'] },
  { id: 'private', repo: 'org/private', weight: 6, max: 1, runsOn: ['ubuntu-latest'] },
];
describe('pool capacity and execution ownership', () => {
  test('fills cheaper capacity before paid fallback and stops at the hard limit', () => {
    const state = emptyState();
    const choices = Array.from({ length: 6 }, (_, i) => transition(state, config, 'take', { key: `job-${i}` }, 0).pool);
    expect(choices).toEqual(['self', 'self', 'public', 'public', 'private', null]);
  });
  test('a lease remains counted past 15 minutes and expires after the workflow limit', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'one' }, 0);
    transition(state, config, 'take', { key: 'two' }, 0);
    expect(rankPools(config, state, 46 * 60_000)[0].id).toBe('public');
    expect(rankPools(config, state, LEASE_MS + 1)[0].id).toBe('self');
  });
  test('a duplicate workflow cannot claim the same attempt, same-owner retries are safe', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'one' }, 0);
    expect(transition(state, config, 'start', { key: 'one', owner: 'run1' }, 1).accepted).toBe(true);
    expect(transition(state, config, 'start', { key: 'one', owner: 'run1' }, 2).accepted).toBe(true);
    expect(transition(state, config, 'start', { key: 'one', owner: 'run2' }, 3).accepted).toBe(false);
    expect(transition(state, config, 'expire', { key: 'one' }, 4).accepted).toBe(false);
  });
  test('migration revokes the queued attempt; late starts and releases cannot affect the new attempt', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'old' }, 0);
    expect(transition(state, config, 'expire', { key: 'old', pool: 'self' }, 1).accepted).toBe(true);
    transition(state, config, 'take', { key: 'new', pool: 'public' }, 2);
    expect(transition(state, config, 'start', { key: 'old', owner: 'late' }, 3).accepted).toBe(false);
    transition(state, config, 'release', { key: 'old' }, 4);
    expect(state.leases.map((lease) => lease.key)).toEqual(['new']);
  });
  test('only infrastructure failure opens the circuit and it can recover', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'one' }, 0);
    transition(state, config, 'release', { key: 'one', outcome: 'failure' }, 1);
    expect(rankPools(config, state, 2)[0].id).toBe('self');
    transition(state, config, 'take', { key: 'two' }, 3);
    transition(state, config, 'expire', { key: 'two', outcome: 'infra-failure' }, 4);
    expect(rankPools(config, state, 5)[0].id).toBe('public');
    expect(rankPools(config, state, 5 * 60_000 + 5)[0].id).toBe('self');
  });
  test('completed receipts prevent a stale probe from resurrecting or taking the same attempt', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'one' }, 0);
    transition(state, config, 'start', { key: 'one', owner: 'run1' }, 1);
    transition(state, config, 'release', { key: 'one', outcome: 'success' }, 2);
    expect(transition(state, config, 'status', { key: 'one' }, 3).closed?.outcome).toBe('success');
    expect(transition(state, config, 'take', { key: 'one' }, 4).pool).toBe(null);
  });
});


test('an interrupted initializer retains its external id after its creation lock expires', () => {
  const state = emptyState();
  expect(transition(state, config, 'register', { key: 'first', slot: 'sha:job' }, 0).accepted).toBe(true);
  expect(transition(state, config, 'register', { key: 'second', slot: 'sha:job' }, 10).accepted).toBe(false);
  const resumed = transition(state, config, 'register', { key: 'third', slot: 'sha:job' }, 60_001);
  expect(resumed).toMatchObject({ accepted: true, key: 'first' });
});

describe('occupancy', () => {
  test('counts live leases per pool, reports open circuits, and changes nothing', () => {
    const state = emptyState();
    transition(state, config, 'take', { key: 'a' }, 0);
    transition(state, config, 'take', { key: 'b' }, 0);
    transition(state, config, 'take', { key: 'c' }, 0);
    transition(state, config, 'release', { key: 'c', outcome: 'infra-failure' }, 1);
    const before = JSON.stringify(state);
    const { pools } = transition(state, config, 'occupancy', { key: '' }, 2) as { pools: { id: string; busy: number; max?: number; circuitUntil?: number }[] };
    expect(pools).toEqual([
      { id: 'self', busy: 2, max: 2 },
      { id: 'public', busy: 0, max: 2, circuitUntil: 1 + 5 * 60_000 },
      { id: 'private', busy: 0, max: 1 },
    ]);
    expect(JSON.stringify(state)).toBe(before);
  });
});
