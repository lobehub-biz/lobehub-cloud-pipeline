import * as stylex from '@stylexjs/stylex';
import { Show } from 'solid-js';
import { Button, SplitButton } from '../components/Button';
import { Chip } from '../components/Chip';
import { openMenu } from '../components/Menu';
import { StatusDot } from '../components/StatusDot';
import { ThemeButton } from '../components/ThemeButton';
import { LABEL } from '../lib/format';
import { Crumb, Grow } from '../layout/AppShell';
import { BOOT } from '../run/boot';
import { rerun } from '../run/api';
import { go } from '../run/route';
import { rerunMenu } from '../run/RunTopBar';
import { jobs, state } from '../run/store';
import { sx } from '../sx';
import { colors, type } from '../tokens.stylex';

const styles = stylex.create({
  sha: { color: colors.textTertiary, fontFamily: type.fontMono, whiteSpace: 'nowrap' },
  narrowOnly: { display: { default: 'none', '@media (max-width: 1023px)': 'inline-flex' } },
  item: { display: 'inline-flex', alignItems: 'center', gap: 8 },
});

/** Log page: relay / repo / #PR (back to the run) · SHA · theme · 重跑此任务. Under 1024 the rail becomes the "任务" menu. */
export function LogTopBar(props: { jobId: string }) {
  const job = () => state()?.jobs.find((j) => j.id === props.jobId);
  const failed = () => jobs().filter((j) => j.result === 'failure').length;
  const pr = () => state()?.run.pr;
  const tasksMenu = (anchor: HTMLElement) =>
    openMenu(
      anchor,
      [
        {
          items: jobs().map((j) => ({
            label: (
              <span {...sx(styles.item)}>
                <StatusDot state={j.result} />
                {j.name}
              </span>
            ),
            hint: LABEL[j.result],
            run: () => go(j.id),
          })),
        },
      ],
      'start',
    );
  return (
    <>
      <Crumb
        parts={[
          { label: 'relay', href: '/pools' },
          { label: BOOT.repo.split('/').pop() || 'run' },
          { label: pr() ? `#${pr()}` : BOOT.sha.slice(0, 8), onClick: () => go(null) },
        ]}
      />
      <Show when={pr()}>
        <span {...sx(styles.sha)}>{BOOT.sha.slice(0, 8)}</span>
      </Show>
      <span {...sx(styles.narrowOnly)}>
        <Button icon="list" popup onClick={(event) => tasksMenu(event.currentTarget as HTMLElement)}>
          任务
          <Show when={failed()}>
            <Chip tone="bad">{failed()} 失败</Chip>
          </Show>
        </Button>
      </span>
      <Grow />
      <ThemeButton />
      <SplitButton
        icon="rerun"
        menuLabel="更多重跑和取消选项"
        onClick={() => rerun('job', props.jobId)}
        onMenu={(anchor) => rerunMenu(anchor, job())}
      >
        重跑此任务
      </SplitButton>
    </>
  );
}
