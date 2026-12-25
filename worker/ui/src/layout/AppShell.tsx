import * as stylex from '@stylexjs/stylex';
import type { JSX } from 'solid-js';
import { sx } from '../sx';
import { colors, size, space, type } from '../tokens.stylex';

/** Layout sheet: a 48px top bar over a body that fills the window and scrolls inside itself. */
const styles = stylex.create({
  shell: { display: 'flex', flexDirection: 'column', height: '100vh', minWidth: 0 },
  top: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    height: size.bar,
    paddingInline: 14,
    minWidth: 0,
    backgroundColor: colors.bar,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
  },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  crumb: { display: 'inline-flex', alignItems: 'center', gap: space.s2, color: colors.textSecondary, whiteSpace: 'nowrap', flexShrink: 0 },
  crumbLink: { color: 'inherit', textDecoration: { default: 'none', ':hover': 'underline' } },
  here: { color: colors.text, font: type.heading },
  slash: { color: colors.separator },
  grow: { flex: 1, minWidth: 0 },
  sep: { width: 1, height: 18, flexShrink: 0, backgroundColor: colors.separator },
});

export function AppShell(props: { top: JSX.Element; children: JSX.Element }) {
  return (
    <div {...sx(styles.shell)}>
      <header {...sx(styles.top)}>{props.top}</header>
      <div {...sx(styles.body)}>{props.children}</div>
    </div>
  );
}

/** `relay / …`: relay opens the pool report; the last part names where you are. */
export function Crumb(props: { parts: { label: string; href?: string; onClick?: () => void; here?: boolean }[] }) {
  return (
    <nav aria-label="位置" {...sx(styles.crumb)}>
      {props.parts.map((part, i) => (
        <>
          {i > 0 && <span aria-hidden="true" {...sx(styles.slash)}>/</span>}
          {part.href || part.onClick ? (
            <a
              href={part.href ?? '#'}
              onClick={(event) => {
                if (!part.onClick) return;
                event.preventDefault();
                part.onClick();
              }}
              {...sx(styles.crumbLink, part.here && styles.here)}
            >
              {part.label}
            </a>
          ) : (
            <span {...sx(part.here && styles.here)}>{part.label}</span>
          )}
        </>
      ))}
    </nav>
  );
}

export function Grow() {
  return <span {...sx(styles.grow)} />;
}

export function Divider() {
  return <span aria-hidden="true" {...sx(styles.sep)} />;
}
