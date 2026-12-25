import * as stylex from '@stylexjs/stylex';
import { createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';
import type { IconName } from '../icons';
import { sx } from '../sx';
import { colors, depth, motion, radius, size, type } from '../tokens.stylex';
import { Icon } from './Icon';

/**
 * Board c-menu. Common items first; destructive ones last, after a separator, in red. The right
 * side holds only a count or a limit. An item with nothing to do stays, disabled, showing 0. A
 * section marked `scroll` scrolls inside the menu past five rows (older attempts). ↑ ↓ move,
 * Enter runs, Esc closes and returns focus to the button that opened it.
 */
export type MenuItem = {
  label: JSX.Element;
  icon?: IconName;
  hint?: string;
  disabled?: boolean;
  warn?: boolean;
  run?: () => void;
  href?: string;
};
export type MenuSection = { cap?: string; items: MenuItem[]; scroll?: boolean };
type Open = { anchor: HTMLElement; sections: MenuSection[]; align: 'start' | 'end' };

const [open, setOpen] = createSignal<Open | null>(null);

export function openMenu(anchor: HTMLElement, sections: MenuSection[], align: 'start' | 'end' = 'end') {
  setOpen({ anchor, sections: sections.filter((section) => section.items.length), align });
}

/** Closes the open menu; true when there was one, so Esc can stop there. */
export function closeMenu(): boolean {
  const current = open();
  if (!current) return false;
  setOpen(null);
  // A split button's anchor is its wrapper; focus goes back to the caret that opened the menu.
  const { anchor } = current;
  (anchor.matches('button, a') ? anchor : anchor.querySelector<HTMLElement>('button:last-child') ?? anchor).focus();
  return true;
}

const ROWS_BEFORE_SCROLL = 5;
const rise = stylex.keyframes({ from: { opacity: 0, transform: 'translateY(-4px)' } });

const styles = stylex.create({
  pop: {
    position: 'fixed',
    zIndex: 20,
    minWidth: 248,
    maxWidth: 'calc(100vw - 16px)',
    padding: 4,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.float,
    boxShadow: depth.float,
    color: colors.text,
    font: type.body,
    animationName: { default: rise, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: motion.menu,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    height: size.control,
    paddingInline: 10,
    borderWidth: 0,
    borderRadius: 6,
    backgroundColor: { default: 'transparent', ':hover': colors.fill, ':focus-visible': colors.fill, ':disabled': 'transparent' },
    color: colors.text,
    font: type.body,
    textAlign: 'start',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    cursor: { default: 'pointer', ':disabled': 'default' },
    opacity: { default: null, ':disabled': 0.45 },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
    outlineOffset: -2,
  },
  warn: { color: colors.negativeText },
  hint: { marginInlineStart: 'auto', paddingInlineStart: 16, color: colors.textTertiary, font: type.meta },
  cap: { padding: '6px 10px 4px', color: colors.textTertiary, font: type.meta },
  hr: { height: 1, marginBlock: 4, backgroundColor: colors.separatorSoft },
  scroll: { maxHeight: `calc(${size.control} * ${ROWS_BEFORE_SCROLL})`, overflowY: 'auto' },
});

function Popover(props: { menu: Open }) {
  let pop!: HTMLDivElement;
  const move = (by: number) => {
    const list = [...pop.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])')];
    const at = list.indexOf(document.activeElement as HTMLElement);
    list[(at + by + list.length) % list.length]?.focus();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    } else if (event.key === 'Tab') {
      setOpen(null);
    }
  };
  const outside = (event: MouseEvent) => {
    if (!pop.contains(event.target as Node) && !props.menu.anchor.contains(event.target as Node)) setOpen(null);
  };
  onMount(() => {
    const anchor = props.menu.anchor.getBoundingClientRect();
    pop.style.top = `${anchor.bottom + 4}px`;
    if (props.menu.align === 'start') pop.style.left = `${Math.max(8, anchor.left)}px`;
    else pop.style.right = `${Math.max(8, innerWidth - anchor.right)}px`;
    pop.querySelector<HTMLElement>('[role=menuitem]:not([disabled])')?.focus();
    document.addEventListener('mousedown', outside);
  });
  onCleanup(() => document.removeEventListener('mousedown', outside));

  return (
    <div ref={pop} role="menu" onKeyDown={onKey} {...sx(styles.pop)}>
      <For each={props.menu.sections}>
        {(section, index) => (
          <>
            <Show when={index() > 0}>
              <div role="separator" {...sx(styles.hr)} />
            </Show>
            <Show when={section.cap}>
              <div {...sx(styles.cap)}>{section.cap}</div>
            </Show>
            <div {...sx(section.scroll && section.items.length > ROWS_BEFORE_SCROLL && styles.scroll)}>
              <For each={section.items}>
                {(item) => (
                  <Dynamic
                    component={item.href ? 'a' : 'button'}
                    role="menuitem"
                    type={item.href ? undefined : 'button'}
                    href={item.href}
                    target={item.href ? '_blank' : undefined}
                    rel={item.href ? 'noopener' : undefined}
                    disabled={item.href ? undefined : item.disabled}
                    onClick={() => {
                      setOpen(null);
                      item.run?.();
                    }}
                    {...sx(styles.item, item.warn && styles.warn)}
                  >
                    <Show when={item.icon}>{(name) => <Icon name={name()} />}</Show>
                    {item.label}
                    <Show when={item.hint}>
                      <span {...sx(styles.hint)}>{item.hint}</span>
                    </Show>
                  </Dynamic>
                )}
              </For>
            </div>
          </>
        )}
      </For>
    </div>
  );
}

/** Mounted once at the app root. */
export function MenuHost() {
  return (
    <Show when={open()} keyed>
      {(menu) => (
        <Portal>
          <Popover menu={menu} />
        </Portal>
      )}
    </Show>
  );
}
