import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';
import { pools } from './env';

/**
 * Pool occupancy, kept in one Durable Object because KV cannot be read back fast enough: eight
 * jobs arriving together all read the same counts, all saw an empty pool and all picked it. A DO
 * answers one request at a time, so the count it returns is the count the next caller will see.
 */
const TTL = 15 * 60 * 1000;

type Entry = { pool: string; key: string; until: number };

export class PoolBoard extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();
    const entries = await this.live(now);

    if (url.pathname === '/release') {
      const key = url.searchParams.get('key') ?? '';
      await this.save(entries.filter((entry) => entry.key !== key));
      return Response.json({ ok: true });
    }

    const fails = (await this.ctx.storage.get<Record<string, number>>('fails')) ?? {};
    const busy = new Map<string, number>();
    for (const entry of entries) busy.set(entry.pool, (busy.get(entry.pool) ?? 0) + 1);

    const ranked = pools(this.env)
      .map((pool) => {
        const running = busy.get(pool.id) ?? 0;
        return {
          id: pool.id,
          full: pool.max !== undefined && running >= pool.max,
          score: pool.weight - (fails[pool.id] ?? 0) * 40 - running * 20,
        };
      })
      // Full pools last rather than out: a burst still has to land somewhere, just not all on one.
      .sort((a, b) => Number(a.full) - Number(b.full) || b.score - a.score);

    if (url.pathname === '/rank') return Response.json({ pools: ranked.map((entry) => entry.id) });

    const key = url.searchParams.get('key') ?? '';
    // `pool` pins the choice, so a retry can claim the pool the first attempt already picked from.
    const want = url.searchParams.get('pool');
    const pick = want ? ranked.find((entry) => entry.id === want) : ranked[0];
    if (!pick) return Response.json({ pool: null, pools: [] });

    // Same job may claim twice (initial pick, then a pinned retry): one entry per key.
    const kept = entries.filter((entry) => entry.key !== key);
    kept.push({ pool: pick.id, key, until: now + TTL });
    entries.length = 0;
    entries.push(...kept);
    await this.save(entries);

    return Response.json({ pool: pick.id, pools: ranked.slice(0, 2).map((entry) => entry.id) });
  }

  private async live(now: number): Promise<Entry[]> {
    const entries = (await this.ctx.storage.get<Entry[]>('entries')) ?? [];
    const alive = entries.filter((entry) => entry.until > now);
    return alive;
  }

  private async save(entries: Entry[]) {
    await this.ctx.storage.put('entries', entries);
  }
}
