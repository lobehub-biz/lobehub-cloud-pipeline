import type { JobState, RunState } from '../../../src/runTypes';
import type { ParsedLog } from '../../../src/ui/parse';
import { plain } from './format';

/** Text an agent can act on without reaching the log host: /log sits behind Access. */
export function agentText(where: { repo: string; origin: string }, job: JobState, run: RunState['run'], lines: string[], parsed: ParsedLog, offset = 0): string {
  const out: string[] = [];
  out.push(`CI failure: ${where.repo || 'repo'}${run.pr ? ` PR #${run.pr}` : ''}${run.title ? ` "${run.title}"` : ''} @ ${run.sha.slice(0, 8)}`);
  out.push(`Job: ${job.name} — ${job.result}${job.attempt > 1 ? `, attempt ${job.attempt}` : ''}${job.pool ? `, pool ${job.pool}` : ''}${job.runner ? ` / ${job.runner}` : ''}`);
  const r = parsed.reason;
  if (r) {
    out.push(`Reason: ${
      r.kind === 'vitest' ? `${r.failed} failing test(s), first: ${r.first}`
      : r.kind === 'tsc' ? `${r.failed} type error(s), first at ${r.first}`
      : r.kind === 'gate' ? `gate failed: ${r.names.join(', ')}`
      : `${r.step} exited ${r.exit}`}`);
  }
  if (parsed.excerpt) {
    out.push('', `--- excerpt (lines ${parsed.excerpt.start + 1 + offset}-${parsed.excerpt.end + 1 + offset}) ---`);
    out.push(lines.slice(parsed.excerpt.start, parsed.excerpt.end + 1).map(plain).join('\n'));
  }
  const failedStep = parsed.steps.find((s) => s.parent === undefined && s.exit);
  const from = failedStep ? failedStep.start : 0;
  const to = failedStep && failedStep.end != null ? failedStep.end : lines.length - 1;
  out.push('', `--- last 200 lines${failedStep ? ` of step ${failedStep.name}` : ''} ---`);
  out.push(lines.slice(Math.max(from, to - 199), to + 1).map(plain).join('\n'));
  out.push('', `Full log (needs a Cloudflare Access session or a bypass for /log/*): curl -s '${where.origin}${job.logUrl}'`);
  return out.join('\n');
}
