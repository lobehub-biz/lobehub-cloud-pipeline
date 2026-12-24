export type PrState = { closed: boolean; sequence: number; version: number };
/** A DO ticket orders observations without relying on GitHub's second-resolution updated_at. */
export function observePr(current?: PrState): PrState {
  const state = current ?? { closed: false, sequence: 0, version: 0 };
  return { ...state, sequence: state.sequence + 1 };
}
export function applyPr(current: PrState | undefined, version: number, closed: boolean): PrState {
  const state = current ?? { closed: false, sequence: version, version: 0 };
  return version < state.version ? state : { ...state, closed, version };
}
