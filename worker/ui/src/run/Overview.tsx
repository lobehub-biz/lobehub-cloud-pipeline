import * as stylex from '@stylexjs/stylex';
import { createMemo, For, Match, Show, Switch } from 'solid-js';
import { unfinished } from '../lib/format';
import { sx } from '../sx';
import { colors, space, type } from '../tokens.stylex';
import { FailureCard } from './FailureCard';
import { JobRows } from './JobRail';
import { error, jobs, state } from './store';

/**
 * Layout sheet, run page: the conclusion, then failure cards 16 apart, in a column at most 1000
 * wide. The rail lists every job, so nothing else repeats here. Under 1024 the rail moves below
 * the cards as "全部任务" with status and pool columns.
 */
const NARROW = '@media (max-width: 1023px)';
const COLLAPSE_AFTER = 3;

const styles = stylex.create({
  scroll: { flex: 1, minWidth: 0, overflowY: 'auto' },
  column: { maxWidth: 1000, padding: `${space.s6} ${space.s6} ${space.s8}` },
  summary: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: space.s3, marginBottom: space.s4 },
  title: { margin: 0, font: type.title, color: colors.text },
  bad: { color: colors.negativeText },
  ok: { color: colors.positive },
  meta: { color: colors.textSecondary, font: type.meta },
  empty: { paddingBlock: 60, color: colors.textTertiary, textAlign: 'center' },
  label: { margin: `${space.s6} 0 ${space.s2}`, color: colors.textTertiary, font: type.meta, display: { default: 'none', [NARROW]: 'block' } },
  rows: {
    display: { default: 'none', [NARROW]: 'block' },
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: 10,
  },
});

export function Overview() {
  const failedIds = createMemo(() => jobs().filter((job) => job.result === 'failure').map((job) => job.id));
  const count = (result: string) => jobs().filter((job) => job.result === result).length;
  const rest = () =>
    [['running', '运行'], ['queued', '排队'], ['pending', '未开始'], ['success', '通过'], ['skipped', '跳过'], ['cancelled', '已取消']]
      .map(([result, label]) => [count(result), label] as const)
      .filter(([n]) => n)
      .map(([n, label]) => `${n} ${label}`)
      .join('、');

  return (
    <main {...sx(styles.scroll)}>
      <div {...sx(styles.column)}>
        <Switch fallback={<div {...sx(styles.empty)}>{error() ? `读取运行状态失败：${error()}` : '正在读取…'}</div>}>
          <Match when={state() && !jobs().length}>
            <div {...sx(styles.empty)}>这个 commit 还没有任何任务记录</div>
          </Match>
          <Match when={state()}>
            {(current) => (
              <>
                <div {...sx(styles.summary)}>
                  <Switch>
                    <Match when={failedIds().length}>
                      <h1 {...sx(styles.title, styles.bad)}>{failedIds().length} 个任务失败</h1>
                      <span {...sx(styles.meta)}>其余 {jobs().length - failedIds().length} 个：{rest()}</span>
                    </Match>
                    <Match when={jobs().some(unfinished)}>
                      <h1 {...sx(styles.title)}>运行中</h1>
                      <span {...sx(styles.meta)}>{jobs().filter((job) => !unfinished(job)).length} / {jobs().length} 已结束</span>
                    </Match>
                    <Match when>
                      <h1 {...sx(styles.title, styles.ok)}>全部通过</h1>
                      <span {...sx(styles.meta)}>{jobs().length} 个任务</span>
                    </Match>
                  </Switch>
                </div>
                <For each={failedIds()}>
                  {(id, index) => (
                    <Show when={jobs().find((job) => job.id === id)}>
                      {(job) => <FailureCard job={job()} run={current().run} collapsed={index() >= COLLAPSE_AFTER} />}
                    </Show>
                  )}
                </For>
                <div {...sx(styles.label)}>全部任务 · {jobs().length}</div>
                <div {...sx(styles.rows)}>
                  <JobRows wide />
                </div>
              </>
            )}
          </Match>
        </Switch>
      </div>
    </main>
  );
}
