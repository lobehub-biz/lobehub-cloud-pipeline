import { createSignal } from 'solid-js';

/** `#job=<id>&L=<n>`: the format external checks already link to. */
export type Route = { job: string | null; line: number };

function parse(): Route {
  const params = new URLSearchParams(location.hash.slice(1));
  return { job: params.get('job'), line: Number(params.get('L')) || 0 };
}

const [route, setRoute] = createSignal<Route>(parse());
export { route };
addEventListener('hashchange', () => setRoute(parse()));

export function go(job: string | null, line?: number) {
  location.hash = job ? `job=${encodeURIComponent(job)}${line ? `&L=${line}` : ''}` : '';
}

/** Records the selected line without a navigation. */
export function replaceLine(job: string, line: number) {
  history.replaceState(null, '', `#job=${encodeURIComponent(job)}&L=${line}`);
}
