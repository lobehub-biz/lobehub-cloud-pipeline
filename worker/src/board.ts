import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';
import { pools } from './env';
import { observePr, applyPr, type PrState } from './prState';
import { emptyState, transition, type PoolState } from './poolState';

/** Pool occupancy is small; generations and receipts are separate records, never one growing blob. */
export class PoolBoard extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const key = url.searchParams.get('key') ?? '';
    const project = url.searchParams.get('project') ?? '';
    if (['/pr-open', '/pr-close', '/pr-status', '/pr-observe'].includes(url.pathname)) {
      const pr = url.searchParams.get('pr');
      if (!pr || !/^\d+$/.test(pr)) return new Response('PR required', { status: 400 });
      return this.ctx.storage.transaction(async (storage) => {
        const key = `pr:${project}:${pr}`;
        const current = await storage.get<PrState>(key);
        if (url.pathname === '/pr-observe') {
          const observed = observePr(current);
          await storage.put(key, observed);
          return Response.json({ version: observed.sequence });
        }
        if (url.pathname !== '/pr-status') await storage.put(key, applyPr(current, Number(url.searchParams.get('version') ?? 0), url.pathname === '/pr-close'));
        return Response.json((await storage.get(key)) ?? { closed: false });
      });
    }

    const result = await this.ctx.storage.transaction(async (storage) => {
      const hot = await storage.get<Pick<PoolState, 'leases' | 'failures'>>('pool-state');
      const state = { ...emptyState(), ...hot };
      const slot = url.searchParams.get('slot') ?? state.leases.find((lease) => lease.key === key)?.slot;
      if (slot) {
        const value = await storage.get<PoolState['slots'][string]>(`slot:${slot}`);
        if (value) state.slots[slot] = value;
      }
      const closed = await storage.get<PoolState['closed'][string]>(`closed:${key}`);
      const terminal = await storage.get<PoolState['results'][string]>(`result:${key}`);
      if (closed) state.closed[key] = closed;
      if (terminal) state.results[key] = terminal;
      const pr = Number(url.searchParams.get('pr') ?? state.leases.find((lease) => lease.key === key)?.pr ?? 0);
      const prState = pr ? await storage.get<PrState>(`pr:${project}:${pr}`) : undefined;
      if (prState?.closed && url.pathname === '/take') return { pool: null, pools: [] };
      if (prState?.closed && url.pathname === '/start') return { accepted: false };
      const requiredVersion = url.searchParams.get('closedVersion');
      if (requiredVersion !== null && (!prState?.closed || prState.version !== Number(requiredVersion))) return { accepted: false };
      const response = transition(state, pools(this.env), url.pathname.slice(1), {
        key,
        pool: url.searchParams.get('pool') ?? undefined,
        owner: url.searchParams.get('owner') ?? undefined,
        outcome: prState?.closed && url.pathname === '/settle' ? 'cancelled' : url.searchParams.get('outcome') ?? undefined,
        pr: pr || undefined,
        exclude: url.searchParams.getAll('exclude'),
        slot,
        next: url.searchParams.get('next') ?? undefined,
        force: url.searchParams.get('force') ?? undefined,
        generation: url.searchParams.get('generation') ?? undefined,
      }, Date.now());
      await storage.put('pool-state', { leases: state.leases, failures: state.failures });
      if (slot && state.slots[slot]) await storage.put(`slot:${slot}`, state.slots[slot]);
      if (state.closed[key]) await storage.put(`closed:${key}`, state.closed[key]);
      if (state.results[key]) await storage.put(`result:${key}`, state.results[key]);
      return response;
    });
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    return Response.json(result);
  }

  async alarm() {
    const now = Date.now();
    for (const prefix of ['slot:', 'closed:', 'result:']) {
      let cursor: string | undefined;
      while (true) {
        const page = await this.ctx.storage.transaction(async (storage) => {
          const records = await storage.list<{ until: number }>({ prefix, limit: 128, startAfter: cursor });
          const expired = [...records].filter(([, value]) => value.until <= now).map(([key]) => key);
          if (expired.length) await storage.delete(expired);
          return { size: records.size, last: [...records.keys()].at(-1) };
        });
        if (page.size < 128) break;
        cursor = page.last;
      }
    }
    await this.ctx.storage.setAlarm(now + 86_400_000);
  }
}
