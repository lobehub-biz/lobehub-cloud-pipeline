import { expect, test } from 'bun:test';
import { applyPr, observePr } from './prState';
test('close and reopen observations are distinct even within the same GitHub updated_at second', () => {
  let state = observePr();
  const close = state.sequence;
  state = applyPr(state, close, true);
  state = observePr(state);
  const reopen = state.sequence;
  state = applyPr(state, reopen, false);
  expect(state.closed).toBe(false);
  expect(applyPr(state, close, true).closed).toBe(false);
});
