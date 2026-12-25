import * as stylex from '@stylexjs/stylex';
import type { JSX } from 'solid-js';
import { sx } from '../sx';
import { colors, radius, type } from '../tokens.stylex';

/** Board c-status: only short machine values (exit code, duration, count), at most one per row. */
export type ChipTone = 'neutral' | 'bad' | 'ok' | 'warn';

const styles = stylex.create({
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
    height: 20,
    paddingInline: 6,
    borderRadius: radius.key,
    backgroundColor: colors.fill,
    color: colors.textSecondary,
    font: type.meta,
    fontFamily: type.fontMono,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  },
  neutral: {},
  bad: { backgroundColor: colors.negativeFill, color: colors.negativeText },
  ok: { backgroundColor: colors.positiveFill, color: colors.positive },
  warn: { backgroundColor: colors.warningFill, color: colors.warning },
});

export function Chip(props: { tone?: ChipTone; children: JSX.Element }) {
  return <span {...sx(styles.chip, styles[props.tone ?? 'neutral'])}>{props.children}</span>;
}
