/**
 * Drops what the retention table says is expired.
 *
 * R2 lifecycle rules are declarative but easy to leave stale after a retention change; this runs
 * the same numbers from code, which is why it lives next to them. Called by `.github/workflows/
 * cleanup.yml`, signed with `HMAC("prune.<day>")` so a leaked URL is worthless tomorrow.
 */
export {};

const base = process.env.WRITE_BASE ?? process.env.VIEWER_BASE;
const secret = process.env.RELAY_SECRET;
if (!base || !secret) throw new Error('WRITE_BASE and RELAY_SECRET are required');

const day = new Date().toISOString().slice(0, 10);
const sig = new Bun.CryptoHasher('sha256', secret).update(`prune.${day}`).digest('hex');

const response = await fetch(`${base}/prune?day=${day}&sig=${sig}`, { method: 'POST' });
const body = (await response.json().catch(() => ({}))) as { deleted?: number; kept?: number };
if (!response.ok) throw new Error(`prune failed: ${response.status} ${JSON.stringify(body)}`);

console.log(`deleted ${body.deleted ?? 0}, kept ${body.kept ?? 0}`);
