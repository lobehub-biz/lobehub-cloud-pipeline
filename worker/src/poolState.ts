import type { Pool } from './env';

// Long enough for checkout + the workflow's 45 minute limit. Terminal paths release early.
export const LEASE_MS = 60 * 60 * 1000;
const CIRCUIT_MS = 5 * 60 * 1000;
export type Lease = { key: string; pool: string; until: number; started?: boolean; owner?: string; slot?: string; pr?: number };
export type PoolState = { results: Record<string, { result: string; until: number }>; slots: Record<string, { key: string; until: number; lockUntil?: number; ready?: boolean; generation?: string }>; leases: Lease[]; failures: Record<string, { count: number; until: number }>; closed: Record<string, { until: number; owner?: string; outcome?: string }> };
export const emptyState = (): PoolState => ({ results: {}, slots: {}, leases: [], failures: {}, closed: {} });

/** Priority is a cost preference, not a share: paid capacity is used only after cheaper pools fill. */
export function rankPools(config: Pool[], state: PoolState, now: number, key?: string): Pool[] {
  const live = state.leases.filter((lease) => lease.until > now && lease.key !== key);
  return config.filter((pool) => {
    const busy = live.filter((lease) => lease.pool === pool.id).length;
    return (pool.max === undefined || busy < pool.max) && (state.failures[pool.id]?.until ?? 0) <= now;
  }).sort((a, b) => b.weight - a.weight);
}

/** All operations run inside the board's storage transaction. An old attempt cannot release a new one. */
export function transition(state: PoolState, config: Pool[], action: string, input: {
  key: string; pool?: string; owner?: string; outcome?: string; exclude?: string[]; slot?: string; next?: string; force?: string; pr?: number; generation?: string;
}, now: number) {
  state.leases = state.leases.filter((lease) => lease.until > now);
  state.closed = Object.fromEntries(Object.entries(state.closed).filter(([, receipt]) => receipt.until > now));
  state.results = Object.fromEntries(Object.entries(state.results).filter(([, result]) => result.until > now));
  state.slots = Object.fromEntries(Object.entries(state.slots).filter(([, slot]) => slot.until > now));
  const slot = input.slot ? state.slots[input.slot] : undefined;
  if (action === 'register') {
    if (!input.slot) return { accepted: false };
    if (slot && input.force !== 'true' && (!input.generation || slot.generation === input.generation)) {
      if (slot.ready || (slot.lockUntil ?? 0) > now) return { accepted: false, key: slot.key };
      slot.lockUntil = now + 60_000;
      return { accepted: true, key: slot.key };
    }
    state.slots[input.slot] = { key: input.key, until: now + 7 * 86_400_000, lockUntil: now + 60_000, generation: input.generation };
    return { accepted: true, key: input.key };
  }
  if (action === 'activate' || action === 'advance') {
    if (!input.slot || slot?.key !== input.key) return { accepted: false };
    state.slots[input.slot] = { ...slot, key: input.next ?? input.key, until: now + 7 * 86_400_000, ready: true };
    return { accepted: true };
  }
  if (action === 'settle') {
    if (slot?.key !== input.key) return { accepted: false };
    state.results[input.key] ??= { result: input.outcome!, until: now + 7 * 86_400_000 };
    return { accepted: true, result: state.results[input.key].result };
  }
  // Read-only: what the run page shows beside a queued job.
  if (action === 'occupancy') {
    return { pools: config.map((pool) => {
      const until = state.failures[pool.id]?.until ?? 0;
      return { id: pool.id, busy: state.leases.filter((lease) => lease.pool === pool.id).length, max: pool.max, ...(until > now ? { circuitUntil: until } : {}) };
    }) };
  }
  const existing = state.leases.find((lease) => lease.key === input.key);
  const ranked = rankPools(config, state, now, input.key).filter((pool) => !input.exclude?.includes(pool.id));
  if (action === 'rank') return { pools: ranked.map((pool) => pool.id) };
  if (action === 'status') return { lease: existing ?? null, closed: state.closed[input.key] ?? null, current: slot?.key ?? null, result: state.results[input.key]?.result ?? null, generation: slot?.generation };
  if (action === 'take') {
    if ((input.slot && slot?.key !== input.key) || state.closed[input.key]) return { pool: null, pools: [] };
    if (existing) return { pool: existing.pool, pools: [existing.pool] };
    const pick = input.pool ? ranked.find((pool) => pool.id === input.pool) : ranked[0];
    if (!pick) return { pool: null, pools: [] };
    state.leases.push({ key: input.key, pool: pick.id, until: now + LEASE_MS, slot: input.slot, pr: input.pr });
    return { pool: pick.id, pools: ranked.map((pool) => pool.id) };
  }
  if (!existing || (input.pool && existing.pool !== input.pool)) return { accepted: false };
  if (action === 'start') {
    if (existing.slot && state.slots[existing.slot]?.key !== input.key) return { accepted: false };
    // Idempotent for network retries by the same workflow run, exclusive against duplicate dispatches.
    if (existing.owner && existing.owner !== input.owner) return { accepted: false };
    existing.started = true;
    existing.owner = input.owner;
    existing.until = now + LEASE_MS;
    return { accepted: true };
  }
  if (action === 'release' || action === 'expire') {
    if (action === 'expire' && existing.started) return { accepted: false };
    state.leases = state.leases.filter((lease) => lease !== existing);
    state.closed[input.key] = { until: now + LEASE_MS, owner: existing.owner, outcome: input.outcome };
    if (input.outcome === 'infra-failure') {
      const count = (state.failures[existing.pool]?.count ?? 0) + 1;
      state.failures[existing.pool] = { count, until: now + CIRCUIT_MS * Math.min(count, 6) };
    } else if (input.outcome === 'success' || input.outcome === 'failure') {
      // A failing test still proves the runner worked. Cancellation says nothing about pool health.
      delete state.failures[existing.pool];
    }
    return { accepted: true };
  }
  return { accepted: false };
}
