/**
 * Structure of a relay log: exec.sh steps, pr-gates sub-steps, the errors inside a failed step,
 * and the excerpt a failure card shows. Self-contained on purpose: the client gets this exact
 * function through `parseLog.toString()`, so it may not reach anything outside its own body.
 */
export type LogStep = { name: string; start: number; end: number | null; exit: number | null; startedAt?: string; parent?: number };
export type LogError = { line: number; source: 'vitest' | 'tsc' | 'eslint' | 'actions' | 'generic' };
export type LogReason =
  | { kind: 'vitest'; failed: number; first: string }
  | { kind: 'tsc'; failed: number; first: string }
  | { kind: 'gate'; names: string[] }
  | { kind: 'exit'; step: string; exit: number | null };
export type ParsedLog = { lines: string[]; steps: LogStep[]; errors: LogError[]; excerpt: { start: number; end: number } | null; reason: LogReason | null };

export function parseLog(text: string, opts: { failed?: boolean } = {}): ParsedLog {
  const ansi = /\u001b\[[0-9;?]*[A-Za-z]/g;
  const lines = text.split('\n').map((line) => {
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
    const at = trimmed.lastIndexOf('\r');
    return at === -1 ? trimmed : trimmed.slice(at + 1);
  });
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const plain = lines.map((line) => line.replace(ansi, ''));

  const steps: LogStep[] = [];
  let open: LogStep | null = null;
  const gatesOf = (parentIndex: number, step: LogStep) => {
    const last = step.end === null ? plain.length - 1 : step.end - 1;
    const headers: number[] = [];
    for (let i = step.start + 1; i <= last; i++) if (/^--- \S/.test(plain[i])) headers.push(i);
    headers.forEach((start, n) => {
      const end = n + 1 < headers.length ? headers[n + 1] - 1 : last;
      const name = plain[start].slice(4).trim();
      let failed = false;
      for (let i = start; i <= end; i++) if (plain[i].startsWith('::error title=' + name + '::')) failed = true;
      steps.push({ name, start, end, exit: failed ? 1 : 0, parent: parentIndex });
    });
  };
  const top: number[] = [];
  for (let i = 0; i < plain.length; i++) {
    const begin = /^===== (.+) @ (\S+) =====$/.exec(plain[i]);
    const finish = /^===== (.+) exit (\d+) =====$/.exec(plain[i]);
    if (begin) {
      open = { name: begin[1], start: i, end: null, exit: null, startedAt: begin[2] };
      top.push(steps.length);
      steps.push(open);
    } else if (finish && open && open.name === finish[1]) {
      open.end = i;
      open.exit = Number(finish[2]);
      open = null;
    }
  }
  for (const index of top.slice()) gatesOf(index, steps[index]);

  const classify = (line: string): LogError['source'] | null => {
    if (/^\s*(FAIL|×)\s/.test(line) || /^(AssertionError|TypeError|ReferenceError|SyntaxError|Error)\b[^:]*:/.test(line)) return 'vitest';
    if (/error TS\d+:/.test(line)) return 'tsc';
    if (/^\s+\d+:\d+\s+error\s/.test(line)) return 'eslint';
    if (/^::error/.test(line)) return 'actions';
    if (/\bERR!|\bELIFECYCLE\b/.test(line)) return 'generic';
    return null;
  };

  const failedSteps = top.map((i) => steps[i]).filter((s) => s.exit !== null && s.exit !== 0);
  const ranges: [number, number][] = top.length
    ? failedSteps.map((s) => [s.start + 1, (s.end ?? plain.length) - 1])
    : opts.failed ? [[0, plain.length - 1]] : [];
  const errors: LogError[] = [];
  for (const [from, to] of ranges) {
    for (let i = from; i <= to; i++) {
      const source = classify(plain[i]);
      if (source) errors.push({ line: i, source });
    }
  }

  let excerpt: ParsedLog['excerpt'] = null;
  const first = errors[0];
  if (first) {
    const gate = steps.find((s) => s.parent !== undefined && s.exit === 1 && s.start <= first.line && (s.end ?? 0) >= first.line);
    const range = ranges.find(([from, to]) => first.line >= from && first.line <= to)!;
    if (gate) {
      excerpt = { start: Math.max(gate.start, first.line - 14), end: first.line };
    } else {
      const start = Math.max(range[0], first.line - 1);
      let end = first.line;
      for (let i = first.line + 1; i <= Math.min(range[1], first.line + 14); i++) {
        if (plain[i].trim() === '' && i > first.line + 1 && plain[i - 1].trim() === '') { end = i - 2; break; }
        end = i;
      }
      excerpt = { start, end };
    }
  } else if (failedSteps.length) {
    const s = failedSteps[0];
    const last = (s.end ?? plain.length) - 1;
    excerpt = { start: Math.max(s.start + 1, last - 19), end: last };
  }

  let reason: LogReason | null = null;
  const gates = steps.filter((s) => s.parent !== undefined && s.exit === 1).map((s) => s.name);
  if (gates.length) reason = { kind: 'gate', names: gates };
  else if (errors.some((e) => e.source === 'vitest')) {
    const counted = plain.map((l) => /^\s*Tests\s+(\d+) failed/.exec(l)).find(Boolean);
    const fails = plain.filter((l) => /^\s*FAIL\s/.test(l));
    const named = fails.map((l) => /FAIL\s+\S+\s+>\s+(.+)$/.exec(l)).find(Boolean);
    reason = { kind: 'vitest', failed: counted ? Number(counted[1]) : fails.length, first: named ? named[1].trim().split(' > ').join(' › ') : '' };
  } else if (errors.some((e) => e.source === 'tsc')) {
    const tsc = errors.filter((e) => e.source === 'tsc');
    reason = { kind: 'tsc', failed: tsc.length, first: plain[tsc[0].line].split(': error')[0].trim() };
  } else if (failedSteps.length) {
    reason = { kind: 'exit', step: failedSteps[0].name, exit: failedSteps[0].exit };
  }

  return { lines, steps, errors, excerpt, reason };
}
