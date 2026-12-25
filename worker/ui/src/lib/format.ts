import type { JobResult, JobState } from '../../../src/runTypes';

export const LABEL: Record<JobResult, string> = { failure: '失败', success: '通过', running: '运行中', queued: '排队', pending: '未开始', skipped: '跳过', cancelled: '已取消' };
const RANK: Record<JobResult, number> = { failure: 0, running: 1, queued: 2, pending: 3, cancelled: 4, success: 5, skipped: 6 };

/** Board c-row-one: failed, running, queued, passed, skipped; `sort` is stable, so .ci/jobs order holds within each. */
export function sortJobs(jobs: readonly JobState[]): JobState[] {
  return [...jobs].sort((a, b) => RANK[a.result] - RANK[b.result]);
}

export function unfinished(job: JobState) {
  return job.result === 'running' || job.result === 'queued' || job.result === 'pending';
}

export function dur(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return '';
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  return m ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export function jobDur(job: JobState, now: number): string {
  if (job.result === 'queued') return `等 ${dur(now - (job.createdAt ?? now))}`;
  if (job.result === 'skipped') return 'scope 跳过';
  const start = job.startedAt ?? job.createdAt;
  return start ? dur((job.finishedAt ?? now) - start) : '';
}

export function clock(ms: number | undefined) {
  return ms ? new Date(ms).toTimeString().slice(0, 8) : '—';
}

export function plain(text: string) {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}

/** A progress bar redraws its line with `\r`; only the last redraw is the line. */
export function cleanLine(raw: string) {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  const at = line.lastIndexOf('\r');
  return at === -1 ? line : line.slice(at + 1);
}

/** "pool / runner", or just the pool. */
export function placement(job: JobState) {
  return job.pool ? job.pool + (job.runner ? ` / ${job.runner}` : '') : null;
}
