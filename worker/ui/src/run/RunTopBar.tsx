import * as stylex from '@stylexjs/stylex';
import { Show } from 'solid-js';
import type { JobState } from '../../../src/runTypes';
import { Button, SplitButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { openMenu, type MenuSection } from '../components/Menu';
import { ThemeButton } from '../components/ThemeButton';
import { dur, unfinished } from '../lib/format';
import { Crumb, Divider, Grow } from '../layout/AppShell';
import { sx } from '../sx';
import { colors, radius, type } from '../tokens.stylex';
import { cancelJobs, rerun } from './api';
import { BOOT } from './boot';
import { jobs, now, state } from './store';

const NARROW = '@media (max-width: 1023px)';

const styles = stylex.create({
  pr: { font: type.heading, color: colors.text, textDecoration: 'none', whiteSpace: 'nowrap', flexShrink: 0 },
  title: { minWidth: 0, flexShrink: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 380 },
  sha: { color: colors.textTertiary, fontFamily: type.fontMono, whiteSpace: 'nowrap', display: { default: 'inline', [NARROW]: 'none' } },
  branch: {
    display: { default: 'inline-flex', [NARROW]: 'none' },
    alignItems: 'center',
    gap: 4,
    height: 20,
    paddingInline: 6,
    borderRadius: radius.key,
    backgroundColor: colors.fill,
    color: colors.textSecondary,
    font: type.meta,
    fontFamily: type.fontMono,
    whiteSpace: 'nowrap',
    minWidth: 0,
    overflow: 'hidden',
  },
  live: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    color: colors.positive,
    font: type.meta,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    '::before': { content: '""', width: 6, height: 6, borderRadius: '50%', backgroundColor: colors.positive },
  },
  done: { color: colors.textSecondary, font: type.meta, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
});

/** The rerun menu: common first, the destructive ones last, in red; counts on the right, 0 when there is nothing to do. */
export function rerunMenu(anchor: HTMLElement, current?: JobState) {
  const all = jobs();
  const failed = all.filter((job) => job.result === 'failure').length;
  const busy = all.filter(unfinished).length;
  const sections: MenuSection[] = [
    {
      items: [
        ...(current ? [{ icon: 'rerun' as const, label: '重跑此任务', run: () => rerun('job', current.id) }] : []),
        { icon: 'rerun', label: '重跑失败的任务', hint: String(failed), disabled: !failed, run: () => rerun('failed') },
        { icon: 'rerunAll', label: '重跑全部', hint: String(all.length), run: () => rerun('all') },
      ],
    },
    {
      items: current
        ? [{ icon: 'stop', label: '取消当前任务', warn: true, disabled: !unfinished(current), run: () => cancelJobs(current.id) }]
        : [{ icon: 'stop', label: '取消进行中的任务', hint: String(busy), warn: true, disabled: !busy, run: () => cancelJobs('all') }],
    },
  ];
  openMenu(anchor, sections);
}

function Elapsed() {
  const started = () => state()?.run.startedAt;
  const running = () => jobs().some(unfinished);
  const end = () => Math.max(...jobs().map((job) => job.finishedAt ?? 0));
  return (
    <Show when={started()}>
      {(start) => (
        <Show when={running()} fallback={<span {...sx(styles.done)}>用时 {dur(end() - start())}</span>}>
          <span {...sx(styles.live)}>运行中 {dur(now() - start())}</span>
        </Show>
      )}
    </Show>
  );
}

/** Run page: relay / repo · #PR title SHA branch · live time · theme · PR · 重跑失败 (N). */
export function RunTopBar() {
  const run = () => state()?.run;
  const failed = () => jobs().filter((job) => job.result === 'failure').length;
  const repoName = BOOT.repo.split('/').pop() || 'run';
  return (
    <>
      <Crumb parts={[{ label: 'relay', href: '/pools' }, { label: repoName }]} />
      <Show when={run()?.pr}>{(pr) => <span {...sx(styles.pr)}>#{pr()}</span>}</Show>
      <Show when={run()?.title}>{(title) => <span title={title()} {...sx(styles.title)}>{title()}</span>}</Show>
      <span {...sx(styles.sha)}>{BOOT.sha.slice(0, 8)}</span>
      <Show when={run()?.headRef}>
        {(ref) => (
          <span {...sx(styles.branch)}>
            <Icon name="branch" size={12} />
            {ref()}
          </span>
        )}
      </Show>
      <Grow />
      <Elapsed />
      <Divider />
      <ThemeButton />
      <Show when={run()?.pr}>{(pr) => <Button icon="pr" href={`https://github.com/${BOOT.repo}/pull/${pr()}`}>PR</Button>}</Show>
      <SplitButton
        icon="rerun"
        menuLabel="更多重跑和取消选项"
        onClick={(anchor) => (failed() ? rerun('failed') : rerunMenu(anchor))}
        onMenu={(anchor) => rerunMenu(anchor)}
      >
        {failed() ? `重跑失败 (${failed()})` : '重跑'}
      </SplitButton>
    </>
  );
}
