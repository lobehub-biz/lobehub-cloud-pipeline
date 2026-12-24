export type Chunk = { offset: number; text: string };

/**
 * What a reader still needs from the ring. `from` is how much of the run the reader already holds;
 * a negative `from` asks for only the last `-from` characters, for a glance at a running job.
 */
export function ringSince(ring: Chunk[], total: number, from: number): string[] {
  const start = from < 0 ? Math.max(0, total + from) : from;
  const out: string[] = [];
  for (const chunk of ring) {
    if (chunk.offset + chunk.text.length <= start) continue;
    out.push(chunk.offset >= start ? chunk.text : chunk.text.slice(start - chunk.offset));
  }
  return out;
}
