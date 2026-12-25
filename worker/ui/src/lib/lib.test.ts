import { describe, expect, test } from 'bun:test';
import { parseLog } from '../../../src/ui/parse';
import type { JobState, RunState } from '../../../src/runTypes';
import { agentText } from './agentText';
import { ansiSegments } from './ansi';
import { dur, jobDur, sortJobs } from './format';

const job = (over: Partial<JobState>): JobState => ({ id: 'x', name: 'x', result: 'success', attempt: 1, attempts: [], logUrl: '/log/sha/x?exp=1&sig=s', ...over });

describe('format', () => {
  test('failures first, then running, queued, passed, skipped; ties keep .ci/jobs order', () => {
    const jobs = [job({ id: 'a' }), job({ id: 'b', result: 'skipped' }), job({ id: 'c', result: 'queued' }), job({ id: 'd', result: 'failure' }), job({ id: 'e' }), job({ id: 'f', result: 'running' }), job({ id: 'g', result: 'failure' })];
    expect(sortJobs(jobs).map((j) => j.id)).toEqual(['d', 'g', 'f', 'c', 'a', 'e', 'b']);
  });

  test('durations read as 9s, 2m05s; a queued job counts its wait and a skipped one says why', () => {
    expect(dur(9_400)).toBe('9s');
    expect(dur(125_000)).toBe('2m05s');
    expect(dur(-1)).toBe('');
    expect(jobDur(job({ result: 'queued', createdAt: 1_000 }), 81_000)).toBe('等 1m20s');
    expect(jobDur(job({ result: 'skipped' }), 0)).toBe('scope 跳过');
    expect(jobDur(job({ result: 'running', startedAt: 10_000 }), 22_000)).toBe('12s');
  });
});

describe('ansi', () => {
  test('colours, bright colours, bold and reset become segments; other escapes vanish', () => {
    expect(ansiSegments('\u001b[31mred\u001b[0m \u001b[1;92mok\u001b[22m!\u001b[2K')).toEqual([
      { text: 'red', fg: 1, bg: -1, bold: false, dim: false, underline: false },
      { text: ' ', fg: -1, bg: -1, bold: false, dim: false, underline: false },
      { text: 'ok', fg: 10, bg: -1, bold: true, dim: false, underline: false },
      { text: '!', fg: 10, bg: -1, bold: false, dim: false, underline: false },
    ]);
  });

  test('256-colour indexes under 16 map to the palette; truecolour is dropped', () => {
    expect(ansiSegments('\u001b[38;5;4ma\u001b[38;2;1;2;3mb')).toEqual([
      { text: 'a', fg: 4, bg: -1, bold: false, dim: false, underline: false },
      { text: 'b', fg: 4, bg: -1, bold: false, dim: false, underline: false },
    ]);
  });
});

describe('agentText', () => {
  test('names the run, the job, the reason, the excerpt and the failed step, without escapes', () => {
    const log = ['===== test @ 2026-12-24T12:01:45Z =====', 'ok', ' FAIL  src/a.test.ts > A > merges', "\u001b[31mAssertionError: expected 1 to be 2\u001b[0m", '===== test exit 1 ====='].join('\n');
    const parsed = parseLog(log, { failed: true });
    const run: RunState['run'] = { sha: '9fedec7a0000', pr: 4821, title: 'fix(session): merge meta' };
    const text = agentText({ repo: 'lobehub-biz/lobehub-cloud', origin: 'https://ci.example' }, job({ name: 'test-app-shard 2/4', result: 'failure', attempt: 2, pool: 'self', runner: 'mac-mini-03' }), run, parsed.lines, parsed, 10);
    expect(text).toContain('CI failure: lobehub-biz/lobehub-cloud PR #4821 "fix(session): merge meta" @ 9fedec7a');
    expect(text).toContain('Job: test-app-shard 2/4 — failure, attempt 2, pool self / mac-mini-03');
    expect(text).toContain('Reason: 1 failing test(s), first: A › merges');
    expect(text).toContain('--- excerpt (lines 12-14) ---');
    expect(text).toContain('--- last 200 lines of step test ---');
    expect(text).toContain("curl -s 'https://ci.example/log/sha/x?exp=1&sig=s'");
    expect(text).not.toContain('\u001b');
  });
});
