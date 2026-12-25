import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import type { JobState, RunState } from '../../../src/runTypes';
import { parseLog, type LogReason, type ParsedLog } from '../../../src/ui/parse';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { agentText } from '../lib/agentText';
import { jobDur, placement } from '../lib/format';
import { isStepLine, LINE, lineElement, lineStyles } from '../log/lines';
import { sx } from '../sx';
import { colors, radius, space, type } from '../tokens.stylex';
import { copy, lineUrl, rerun } from './api';
import { BOOT } from './boot';
import { go } from './route';
import { now } from './store';

/**
 * Board c-card2-quiet. A neutral card; red only on the short rail before the title, the exit chip,
 * and the error lines' numbers and text. The reason is one sentence in body colour. The excerpt
 * shows at most 8 lines around the first error. "打开日志 Lnnn" is the one secondary button; the
 * rest are text buttons, "重跑此任务" on the right.
 */
type Excerpt = { lines: string[]; parsed: ParsedLog; offset: number };
const [excerpts, setExcerpts] = createStore<Record<string, Excerpt | 'loading' | 'error'>>({});
const EXCERPT_LINES = 8;

async function loadExcerpt(job: JobState) {
  const key = job.key!;
  setExcerpts(key, 'loading');
  try {
    const res = await fetch(`${job.logUrl}&tail=400`);
    if (!res.ok) throw new Error(String(res.status));
    const offset = Number(res.headers.get('x-line-offset') ?? 0);
    const parsed = parseLog(await res.text(), { failed: true });
    setExcerpts(key, { lines: parsed.lines, parsed, offset });
  } catch {
    setExcerpts(key, 'error');
  }
}

function reasonText(reason: LogReason | null, steps: ParsedLog['steps']) {
  if (reason?.kind === 'vitest') return `${reason.failed} 个测试失败${reason.first ? `：${reason.first}` : ''}`;
  if (reason?.kind === 'tsc') return `${reason.failed} 个类型错误，第一个在 ${reason.first}`;
  if (reason?.kind === 'gate') return `${reason.names.join('、')} 失败`;
  if (reason?.kind === 'exit') return `${reason.step} 以 exit ${reason.exit} 结束，没有找到错误行`;
  const exit = steps.find((step) => step.parent === undefined && step.exit)?.exit;
  return exit ? `exit ${exit}，没有找到错误行` : '失败，没有找到错误行';
}

/** Eight lines with the first error second from the top, inside the parser's excerpt. */
function excerptWindow(parsed: ParsedLog) {
  const { start, end } = parsed.excerpt!;
  const first = parsed.errors[0]?.line ?? start;
  const from = Math.max(start, Math.min(first - 1, end - EXCERPT_LINES + 1));
  return { from, to: Math.min(end, from + EXCERPT_LINES - 1) };
}

const styles = stylex.create({
  card: {
    position: 'relative',
    marginBottom: space.s4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.card,
    overflow: 'hidden',
    '::before': {
      content: '""',
      position: 'absolute',
      insetInlineStart: 0,
      top: 14,
      width: 2,
      height: 20,
      borderRadius: '0 2px 2px 0',
      backgroundColor: colors.negative,
    },
  },
  head: { display: 'flex', alignItems: 'center', gap: 10, padding: `10px 12px 4px ${space.card}`, minWidth: 0 },
  collapsedHead: { paddingBottom: 10 },
  name: { font: type.heading, whiteSpace: 'nowrap' },
  meta: { minWidth: 0, color: colors.textSecondary, font: type.meta, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  grow: { flex: 1 },
  reason: { padding: `0 ${space.card} 4px`, color: colors.text },
  note: { padding: `6px ${space.card} 10px`, color: colors.textSecondary },
  excerpt: {
    margin: `6px 12px 12px`,
    paddingBlock: 4,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separatorSoft,
    borderRadius: 6,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  acts: { display: 'flex', alignItems: 'center', gap: 6, padding: '0 12px 12px' },
});

export function FailureCard(props: { job: JobState; run: RunState['run']; collapsed: boolean }) {
  const [collapsed, setCollapsed] = createSignal(props.collapsed);
  // A rerun gives the job a new attempt key, and with it a new excerpt.
  createEffect(() => {
    const key = props.job.key;
    if (key && excerpts[key] === undefined) loadExcerpt(props.job);
  });
  const excerpt = () => (props.job.key ? excerpts[props.job.key] : undefined);
  const ready = () => (typeof excerpt() === 'object' ? (excerpt() as Excerpt) : null);
  const firstLine = createMemo(() => {
    const ex = ready();
    if (!ex?.parsed.excerpt) return 0;
    return (ex.parsed.errors[0]?.line ?? ex.parsed.excerpt.start) + 1 + ex.offset;
  });
  const exit = () => ready()?.parsed.steps.find((step) => step.parent === undefined && step.exit)?.exit;
  const reason = () => {
    const ex = ready();
    // A job that never started, or ended without parseable output, is explained by its note.
    if (props.job.note && (!props.job.started || !ex?.parsed.excerpt)) return props.job.note;
    return ex ? reasonText(ex.parsed.reason, ex.parsed.steps) : '失败';
  };
  const lines = createMemo(() => {
    const ex = ready();
    if (!ex?.parsed.excerpt) return null;
    const { from, to } = excerptWindow(ex.parsed);
    const errors = new Set(ex.parsed.errors.map((error) => error.line));
    const out: HTMLElement[] = [];
    for (let i = from; i <= to; i++) {
      out.push(lineElement(i + 1 + ex.offset, ex.lines[i], errors.has(i) ? LINE.errQuiet : isStepLine(ex.lines[i]) ? LINE.step : 0));
    }
    return out;
  });
  const meta = () => [props.job.attempt > 1 ? `第 ${props.job.attempt} 次尝试` : null, placement(props.job), jobDur(props.job, now())].filter(Boolean).join(' · ');

  return (
    <article {...sx(styles.card)}>
      <div {...sx(styles.head, collapsed() && styles.collapsedHead)}>
        <span {...sx(styles.name)}>{props.job.name}</span>
        <Show when={exit()}>{(code) => <Chip tone="bad">exit {code()}</Chip>}</Show>
        <span {...sx(styles.meta)}>{meta()}</span>
        <span {...sx(styles.grow)} />
        <Show when={props.job.runUrl}>{(href) => <Button variant="ghost" icon="ext" label="打开 Actions run" href={href()} />}</Show>
        <Button variant="ghost" icon={collapsed() ? 'down' : 'up'} label={collapsed() ? '展开' : '折叠'} onClick={() => setCollapsed(!collapsed())} />
      </div>
      <Show when={!collapsed()}>
        <div {...sx(styles.reason)}>{reason()}</div>
        <Show when={excerpt() === 'loading' || excerpt() === undefined}>
          <div {...sx(styles.note)}>正在读取日志…</div>
        </Show>
        <Show when={excerpt() === 'error'}>
          <div {...sx(styles.note)}>读取日志失败，打开日志查看完整内容</div>
        </Show>
        <Show when={lines()}>{(nodes) => <div {...sx(styles.excerpt, lineStyles.log)}>{nodes()}</div>}</Show>
        <div {...sx(styles.acts)}>
          <Button icon="terminal" hint={firstLine() ? `L${firstLine()}` : undefined} onClick={() => go(props.job.id, firstLine())}>
            打开日志
          </Button>
          <Button
            variant="text"
            icon="bot"
            disabled={!ready()}
            onClick={() => {
              const ex = ready()!;
              copy(agentText({ repo: BOOT.repo, origin: location.origin }, props.job, props.run, ex.lines, ex.parsed, ex.offset), '已复制给 Agent 的失败摘要');
            }}
          >
            复制给 Agent
          </Button>
          <Button variant="text" icon="link" onClick={() => copy(lineUrl(props.job.id, firstLine()), '已复制行链接')}>
            复制行链接
          </Button>
          <span {...sx(styles.grow)} />
          <Button variant="text" icon="rerun" onClick={() => rerun('job', props.job.id)}>
            重跑此任务
          </Button>
        </div>
      </Show>
    </article>
  );
}
