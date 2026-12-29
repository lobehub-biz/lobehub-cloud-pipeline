import { describe, expect, test } from 'bun:test';

import { LABEL } from '../src/env';
import { startsRun } from '../src/events';

const REPO = 'lobehub-biz/lobehub-cloud';
const RULE = { repo: REPO, branch: 'main', label: LABEL };
const repository = { full_name: REPO };
const pr = (over: Record<string, unknown> = {}) => ({ base: { ref: 'main' }, draft: false, head: { sha: 'abc' }, labels: [], number: 1, ...over });

describe('startsRun', () => {
  test('a push to main starts nothing: the merged PR already ran every stage', () => {
    expect(startsRun('push', { after: 'abc', ref: 'refs/heads/main', repository }, RULE)).toBe(false);
  });

  test('a push to any other branch starts nothing', () => {
    expect(startsRun('push', { after: 'abc', ref: 'refs/heads/feat/x', repository }, RULE)).toBe(false);
  });

  test.each(['opened', 'synchronize', 'reopened', 'ready_for_review'])('a ready PR into main runs on %s', (action) => {
    expect(startsRun('pull_request', { action, pull_request: pr(), repository }, RULE)).toBe(true);
  });

  test('a PR into another branch starts nothing', () => {
    expect(startsRun('pull_request', { action: 'synchronize', pull_request: pr({ base: { ref: 'canary' } }), repository }, RULE)).toBe(false);
  });

  test('a draft waits until it is marked ready or labelled', () => {
    const draft = pr({ draft: true });
    expect(startsRun('pull_request', { action: 'synchronize', pull_request: draft, repository }, RULE)).toBe(false);
    expect(startsRun('pull_request', { action: 'labeled', label: { name: LABEL }, pull_request: draft, repository }, RULE)).toBe(true);
    expect(startsRun('pull_request', { action: 'labeled', label: { name: 'other' }, pull_request: draft, repository }, RULE)).toBe(false);
  });

  test('closing or unlabelling starts nothing', () => {
    expect(startsRun('pull_request', { action: 'closed', pull_request: pr(), repository }, RULE)).toBe(false);
    expect(startsRun('pull_request', { action: 'unlabeled', label: { name: LABEL }, pull_request: pr(), repository }, RULE)).toBe(false);
  });

  test('another repository starts nothing', () => {
    expect(startsRun('pull_request', { action: 'opened', pull_request: pr(), repository: { full_name: 'x/y' } }, RULE)).toBe(false);
  });
});
