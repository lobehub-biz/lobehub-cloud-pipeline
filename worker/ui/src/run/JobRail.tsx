import * as stylex from '@stylexjs/stylex';
import { For, Show } from 'solid-js';
import type { JobState } from '../../../src/runTypes';
import { StatusDot } from '../components/StatusDot';
import { jobDur, LABEL } from '../lib/format';
import { sx } from '../sx';
import { colors, size, space, type } from '../tokens.stylex';
import { go, route } from './route';
import { jobs, now } from './store';

/**
 * Board c-row-one: one line per job (dot, name, duration), 32 tall, in the order failed, running,
 * queued, passed, skipped. The current job has a fill and a 2px rail, red when it failed; keyboard
 * focus is a separate accent outline. Names truncate, durations never do.
 */
const NARROW = '@media (max-width: 1023px)';

const styles = stylex.create({
  rail: {
    flexShrink: 0,
    width: 280,
    overflowY: 'auto',
    backgroundColor: colors.surface,
    borderInlineEndWidth: 1,
    borderInlineEndStyle: 'solid',
    borderInlineEndColor: colors.separator,
    display: { default: 'block', [NARROW]: 'none' },
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: space.s2,
    height: 40,
    paddingInline: space.card,
    color: colors.textTertiary,
    font: type.meta,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separatorSoft,
  },
  grow: { flex: 1 },
  row: {
    display: 'grid',
    gridTemplateColumns: '16px minmax(0, 1fr) auto',
    alignItems: 'center',
    columnGap: 10,
    width: '100%',
    height: size.row,
    paddingInline: space.card,
    margin: 0,
    borderWidth: 0,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: colors.separatorSoft,
    backgroundColor: { default: 'transparent', ':hover': colors.fill },
    color: colors.text,
    font: type.body,
    textAlign: 'start',
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
    outlineOffset: -2,
  },
  wide: { gridTemplateColumns: '16px minmax(0, 1fr) 100px 120px 64px' },
  first: { borderTopWidth: 0 },
  current: { backgroundColor: { default: colors.fill, ':hover': colors.fill }, boxShadow: `inset 2px 0 0 ${colors.text}` },
  currentFailed: { boxShadow: `inset 2px 0 0 ${colors.negative}` },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { color: colors.textSecondary, font: type.meta, whiteSpace: 'nowrap' },
  mono: { fontFamily: type.fontMono },
  dur: { color: colors.textSecondary, font: type.meta, fontFamily: type.fontMono, fontVariantNumeric: 'tabular-nums', textAlign: 'end', whiteSpace: 'nowrap' },
});

function JobRow(props: { job: JobState; first: boolean; wide?: boolean }) {
  const current = () => route().job === props.job.id;
  return (
    <button
      type="button"
      aria-current={current() ? 'page' : undefined}
      onClick={() => go(props.job.id)}
      {...sx(
        styles.row,
        props.wide && styles.wide,
        props.first && styles.first,
        current() && styles.current,
        current() && props.job.result === 'failure' && styles.currentFailed,
      )}
    >
      <StatusDot state={props.job.result} />
      <span {...sx(styles.name)}>{props.job.name}</span>
      <Show when={props.wide}>
        <span {...sx(styles.meta)}>{props.job.phase === 'capacity' ? '等待池容量' : LABEL[props.job.result]}</span>
        <span {...sx(styles.meta, styles.mono)}>{props.job.pool ?? '—'}</span>
      </Show>
      <span {...sx(styles.dur)}>{jobDur(props.job, now()) || '—'}</span>
    </button>
  );
}

/** Rows keyed by job id: a poll replaces every job object, and the rows must not be rebuilt for it. */
export function JobRows(props: { wide?: boolean }) {
  const ids = () => jobs().map((job) => job.id);
  return (
    <For each={ids()}>
      {(id, index) => (
        <Show when={jobs().find((job) => job.id === id)}>
          {(job) => <JobRow job={job()} first={index() === 0} wide={props.wide} />}
        </Show>
      )}
    </For>
  );
}

export function JobRail() {
  return (
    <aside aria-label="全部任务" {...sx(styles.rail)}>
      <div {...sx(styles.head)}>
        全部任务 · {jobs().length}
        <span {...sx(styles.grow)} />
        j / k
      </div>
      <JobRows />
    </aside>
  );
}
