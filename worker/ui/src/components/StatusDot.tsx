import * as stylex from '@stylexjs/stylex';
import { sx } from '../sx';
import { colors } from '../tokens.stylex';

/**
 * Board c-status-pulse. Always followed by text or a job name: colour alone never carries state.
 * Queued and skipped are hollow, cancelled is hollow and struck through, and running pulses every
 * 1.6s, the only motion on the page, still under reduced motion.
 */
export type DotState = 'failure' | 'running' | 'queued' | 'pending' | 'success' | 'skipped' | 'cancelled';

const pulse = stylex.keyframes({
  '0%': { boxShadow: `0 0 0 0 color-mix(in srgb, ${colors.warning} 45%, transparent)` },
  '100%': { boxShadow: '0 0 0 6px transparent' },
});

const styles = stylex.create({
  dot: {
    position: 'relative',
    display: 'inline-block',
    flexShrink: 0,
    width: 8,
    height: 8,
    borderRadius: '50%',
    backgroundColor: colors.textTertiary,
  },
  failure: { backgroundColor: colors.negative },
  success: { backgroundColor: colors.positive },
  running: {
    backgroundColor: colors.warning,
    animationName: { default: pulse, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: '1.6s',
    animationTimingFunction: 'cubic-bezier(.22, 1, .36, 1)',
    animationIterationCount: 'infinite',
  },
  queued: { backgroundColor: 'transparent', borderWidth: '1.5px', borderStyle: 'dashed', borderColor: colors.textSecondary },
  pending: { backgroundColor: 'transparent', borderWidth: '1.5px', borderStyle: 'dashed', borderColor: colors.textSecondary },
  skipped: { backgroundColor: 'transparent', borderWidth: '1.5px', borderStyle: 'solid', borderColor: colors.textTertiary },
  cancelled: {
    backgroundColor: 'transparent',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: colors.textTertiary,
    '::after': {
      content: '""',
      position: 'absolute',
      insetInline: 0,
      top: 2,
      height: 1.5,
      backgroundColor: colors.textTertiary,
    },
  },
});

export function StatusDot(props: { state: DotState }) {
  return <span aria-hidden="true" {...sx(styles.dot, styles[props.state])} />;
}
