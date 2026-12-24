import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';
import { ringSince, type Chunk } from './ring';

const RING_LIMIT = 512 * 1024;


/**
 * One instance per run. Purely a realtime pipe: the ring only serves the gap between what a
 * viewer already has and what arrives next, R2 keeps the archive. `acceptWebSocket` lets the
 * object hibernate while a viewer is connected, so an idle viewer costs nothing between chunks.
 */
export class LogRoom extends DurableObject<Env> {
  private ring: Chunk[] = [];
  private bytes = 0;
  private total = 0;

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/done')) {
      await this.finish();
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
      return new Response('done');
    }
    if (request.headers.get('upgrade') === 'websocket') {
      return this.upgrade(Number(url.searchParams.get('from') ?? 0));
    }
    // The same ring over plain HTTP, for a client that cannot hold a socket open.
    if (request.method === 'GET') {
      const held = this.ring.reduce((sum, chunk) => sum + chunk.text.length, 0);
      return new Response(ringSince(this.ring, this.total, Number(url.searchParams.get('from') ?? 0)).join(''), {
        headers: { 'x-ring-start': String(this.total - held) },
      });
    }

    const chunk = await request.text();
    if (!chunk) return new Response('empty', { status: 400 });

    this.ring.push({ offset: this.total, text: chunk });
    this.total += chunk.length;
    this.bytes += chunk.length;
    while (this.bytes > RING_LIMIT && this.ring.length > 1) this.bytes -= this.ring.shift()!.text.length;

    // The runtime's list, not an in-memory set: after hibernation a fresh instance has no set.
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(chunk);
      } catch {}
    }
    return new Response('ok');
  }

  /** `from` is the length the page already holds, so the archive is not re-sent; negative asks for a tail. */
  private upgrade(from: number): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    for (const text of ringSince(this.ring, this.total, from)) server.send(text);

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketClose(socket: WebSocket, code: number) {
    try { socket.close(code); } catch {}
  }

  /**
   * The run is over. Everything the pagers still need lives in R2, so the ring can go; the
   * alarm is only a backstop for a run that never calls this.
   */
  private async finish() {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(1000, 'run finished');
      } catch {}
    }
    this.ring = [];
    this.bytes = 0;
    await this.ctx.storage.deleteAll();
  }

  override async alarm() {
    await this.finish();
  }
}
