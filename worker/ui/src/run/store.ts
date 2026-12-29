import { createMemo, createRoot, createSignal } from 'solid-js';
import type { RunState } from '../../../src/runTypes';
import { sortJobs, unfinished } from '../lib/format';
import { withQuery } from './api';
import { BOOT } from './boot';

/**
 * The run as `/r/<sha>/state` describes it. Polled every 5s while any job is unfinished and the
 * tab is visible; `now` ticks each second only then, for the live durations.
 */
const [state, setState] = createSignal<RunState | null>(null);
const [error, setError] = createSignal<string | null>(null);
const [now, setNow] = createSignal(Date.now());
export { error, now, state };

// Page-lifetime derivations, owned by a root that is never disposed.
const { jobs, busy } = createRoot(() => {
  const sorted = createMemo(() => sortJobs(state()?.jobs ?? []));
  return { jobs: sorted, busy: createMemo(() => !state() || sorted().some(unfinished)) };
});
export { jobs };

let poll = 0;
export async function refresh() {
  try {
    const res = await fetch(withQuery(`/r/${BOOT.project}/${BOOT.sha}/state`), { cache: 'no-store' });
    if (!res.ok) throw new Error(`state ${res.status}`);
    setState(await res.json());
    setError(null);
  } catch (e) {
    setError(e instanceof Error ? e.message : String(e));
  }
  clearTimeout(poll);
  if (busy() && !document.hidden) poll = window.setTimeout(refresh, 5000);
}

export function startPolling() {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  setInterval(() => {
    if (busy() && !document.hidden) setNow(Date.now());
  }, 1000);
  refresh();
}
