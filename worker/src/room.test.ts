import { expect, mock, test } from 'bun:test';

mock.module('cloudflare:workers', () => ({ DurableObject: class { ctx: any; env: any; constructor(ctx: any, env: any) { this.ctx = ctx; this.env = env; } } }));
const { LogRoom } = await import('./room');

// Another test file may have mocked the runtime base class first; set ctx explicitly either way.
const make = (ctx: any) => Object.assign(new LogRoom(ctx, {} as any), { ctx });
const socket = () => { const sent: string[] = []; return { sent, send: (s: string) => sent.push(s), close: () => {} }; };

test('a viewer still gets chunks after the room woke from hibernation', async () => {
  const viewer = socket();
  // A fresh instance: its in-memory subscriber set is empty, the runtime still holds the socket.
  const room = make({ getWebSockets: () => [viewer], acceptWebSocket: () => {}, storage: { setAlarm: async () => {}, deleteAll: async () => {} } });
  await room.fetch(new Request('https://room/k', { method: 'POST', body: 'line one\n' }));
  expect(viewer.sent).toEqual(['line one\n']);
});

test('a read of the ring says where the ring starts in the whole log', async () => {
  const room = make({ getWebSockets: () => [], acceptWebSocket: () => {}, storage: {} });
  await room.fetch(new Request('https://room/k', { method: 'POST', body: 'x'.repeat(400 * 1024) }));
  await room.fetch(new Request('https://room/k', { method: 'POST', body: 'y'.repeat(200 * 1024) }));
  const res = await room.fetch(new Request('https://room/k/since?from=0'));
  expect(res.headers.get('x-ring-start')).toBe(String(400 * 1024));
  expect((await res.text()).length).toBe(200 * 1024);
});
