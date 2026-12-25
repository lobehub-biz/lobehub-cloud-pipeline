import * as stylex from '@stylexjs/stylex';
import { Show, splitProps, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { IconName } from '../icons';
import { sx, type Styles } from '../sx';
import { colors, motion, radius, size, type } from '../tokens.stylex';
import { Icon } from './Icon';
import { Kbd } from './Kbd';

/**
 * Board c-button. Primary: ink, one per screen, the top bar's right end. Secondary: cards and
 * toolbars. Ghost: icon only. Danger: only "jump to error". Toggle: wrap, Aa, .*. Text: the quiet
 * actions under a failure card's excerpt. A label that does not fit loses its number, then its
 * text (kept in aria-label), then moves into the ⋯ menu; a row of buttons never wraps.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'toggle' | 'text';

const spin = stylex.keyframes({ to: { transform: 'rotate(360deg)' } });

const styles = stylex.create({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
    height: size.control,
    paddingInline: 10,
    margin: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.control,
    backgroundColor: { default: colors.surface, ':hover': colors.fill, ':disabled': colors.surface },
    color: colors.text,
    font: type.body,
    whiteSpace: 'nowrap',
    textDecoration: 'none',
    cursor: { default: 'pointer', ':disabled': 'default' },
    opacity: { default: null, ':disabled': 0.45 },
    transform: { default: null, ':active:not(:disabled)': 'scale(.98)' },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
    outlineOffset: 2,
    transition: `background-color ${motion.quick}, border-color ${motion.quick}, color ${motion.quick}, transform ${motion.quick}`,
  },
  primary: {
    backgroundColor: {
      default: colors.primary,
      ':hover': `color-mix(in srgb, ${colors.primary} 88%, ${colors.bg})`,
      ':disabled': colors.primary,
    },
    borderColor: colors.primaryLine,
    color: colors.onPrimary,
  },
  ghost: {
    backgroundColor: { default: 'transparent', ':hover': colors.fill, ':disabled': 'transparent' },
    borderColor: 'transparent',
    color: { default: colors.textSecondary, ':hover': colors.text },
  },
  danger: {
    backgroundColor: {
      default: colors.negativeFill,
      ':hover': `color-mix(in srgb, ${colors.negativeFill} 70%, ${colors.negativeLine})`,
    },
    borderColor: colors.negativeLine,
    color: colors.negativeText,
  },
  on: {
    backgroundColor: { default: colors.accentFill, ':hover': colors.accentFill },
    borderColor: colors.accentLine,
    color: colors.accent,
  },
  text: {
    paddingInline: 8,
    backgroundColor: { default: 'transparent', ':hover': colors.fill, ':disabled': 'transparent' },
    borderColor: 'transparent',
    color: { default: colors.textSecondary, ':hover': colors.text },
  },
  small: { height: 24, paddingInline: 8, font: type.meta },
  iconOnly: { width: size.control, paddingInline: 0 },
  iconOnlySmall: { width: 24 },
  spinner: {
    display: 'inline-flex',
    animationName: spin,
    animationDuration: '.8s',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
  },
  hint: { color: colors.textTertiary, font: type.meta },
});

const variants: Record<ButtonVariant, Styles> = {
  primary: styles.primary,
  secondary: null,
  ghost: styles.ghost,
  danger: styles.danger,
  toggle: null,
  text: styles.text,
};

export type ButtonProps = {
  variant?: ButtonVariant;
  small?: boolean;
  icon?: IconName;
  /** Visible label; without one the button is icon-only and needs `label`. */
  children?: JSX.Element;
  /** Accessible name; also the tooltip of an icon-only button. */
  label?: string;
  /** Trailing keycap, e.g. ⌘F. */
  kbd?: string;
  /** Trailing quiet text, e.g. the L142 of "打开日志". */
  hint?: string;
  /** A toggle's state. */
  on?: boolean;
  /** Keeps the width; the icon becomes a spinner. */
  loading?: boolean;
  disabled?: boolean;
  href?: string;
  title?: string;
  popup?: boolean;
  xstyle?: Styles;
  ref?: (el: HTMLElement) => void;
  onClick?: (event: MouseEvent) => void;
};

export function Button(props: ButtonProps) {
  const [local] = splitProps(props, ['variant', 'small', 'icon', 'children', 'label', 'kbd', 'hint', 'on', 'loading', 'disabled', 'href', 'title', 'popup', 'xstyle', 'ref', 'onClick']);
  const iconOnly = () => local.children == null;
  const variant = () => local.variant ?? 'secondary';
  const iconSize = () => (variant() === 'ghost' || iconOnly() ? 14 : 13);
  return (
    <Dynamic
      component={local.href ? 'a' : 'button'}
      ref={local.ref}
      type={local.href ? undefined : 'button'}
      href={local.href}
      target={local.href ? '_blank' : undefined}
      rel={local.href ? 'noopener' : undefined}
      disabled={local.href ? undefined : local.disabled || local.loading}
      aria-label={local.label}
      aria-pressed={variant() === 'toggle' ? Boolean(local.on) : undefined}
      aria-haspopup={local.popup ? 'menu' : undefined}
      aria-busy={local.loading || undefined}
      title={local.title ?? (iconOnly() ? local.label : undefined)}
      onClick={(event: MouseEvent) => local.onClick?.(event)}
      {...sx(
        styles.base,
        variants[variant()],
        variant() === 'toggle' && local.on && styles.on,
        local.small && styles.small,
        iconOnly() && styles.iconOnly,
        iconOnly() && local.small && styles.iconOnlySmall,
        local.xstyle,
      )}
    >
      <Show when={local.loading} fallback={local.icon && <Icon name={local.icon} size={iconSize()} />}>
        <span {...sx(styles.spinner)}>
          <Icon name="spinner" size={iconSize()} />
        </span>
      </Show>
      {local.children}
      <Show when={local.hint}>
        <span {...sx(styles.hint)}>{local.hint}</span>
      </Show>
      <Show when={local.kbd}>
        <Kbd>{local.kbd}</Kbd>
      </Show>
    </Dynamic>
  );
}

const split = stylex.create({
  wrap: { display: 'inline-flex', flexShrink: 0 },
  main: { borderStartEndRadius: 0, borderEndEndRadius: 0 },
  more: {
    borderStartStartRadius: 0,
    borderEndStartRadius: 0,
    borderInlineStartColor: `color-mix(in srgb, ${colors.onPrimary} 25%, transparent)`,
    width: 24,
  },
});

/** Primary split button: the main half does the likely thing, the caret opens the rest. */
export function SplitButton(props: { icon?: IconName; children: JSX.Element; onClick: (anchor: HTMLElement) => void; menuLabel: string; onMenu: (anchor: HTMLElement) => void }) {
  let wrap!: HTMLSpanElement;
  return (
    <span ref={wrap} {...sx(split.wrap)}>
      <Button variant="primary" icon={props.icon} onClick={() => props.onClick(wrap)} xstyle={split.main}>
        {props.children}
      </Button>
      <Button variant="primary" icon="down" label={props.menuLabel} popup onClick={() => props.onMenu(wrap)} xstyle={split.more} />
    </span>
  );
}
