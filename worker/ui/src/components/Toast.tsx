import * as stylex from '@stylexjs/stylex';
import { createSignal, For, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { sx } from '../sx';
import { colors, depth, motion, radius, type } from '../tokens.stylex';
import { Icon } from './Icon';

/**
 * Board c-toast-br: bottom right, newest at the bottom, at most three. Only the result of the
 * action just taken. Success reads "已 + 动词 + 对象" and leaves after 2.4s; failure reads
 * "操作失败：原因", stays, and offers 重试 and ×.
 */
type Toast = { id: number; text: string; bad: boolean; retry?: () => void };

const MAX = 3;
const SUCCESS_MS = 2400;
const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextId = 0;

function dismiss(id: number) {
  setToasts((list) => list.filter((item) => item.id !== id));
}

export function toast(text: string, failure?: { retry?: () => void }) {
  const item: Toast = { id: nextId++, text, bad: Boolean(failure), retry: failure?.retry };
  setToasts((list) => [...list, item].slice(-MAX));
  if (!failure) setTimeout(() => dismiss(item.id), SUCCESS_MS);
}

const enter = stylex.keyframes({ from: { opacity: 0, transform: 'translateY(8px)' } });

const styles = stylex.create({
  host: {
    position: 'fixed',
    zIndex: 30,
    insetInlineEnd: 16,
    insetBlockEnd: 16,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 8,
    pointerEvents: 'none',
  },
  toast: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minHeight: 36,
    maxWidth: 'min(480px, calc(100vw - 32px))',
    paddingInline: 12,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.float,
    boxShadow: depth.float,
    color: colors.text,
    font: type.body,
    pointerEvents: 'auto',
    animationName: { default: enter, '@media (prefers-reduced-motion: reduce)': 'none' },
    animationDuration: motion.enter,
  },
  bad: { borderColor: colors.negativeLine, color: colors.negativeText },
  text: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  action: {
    padding: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: colors.accent,
    font: type.body,
    fontWeight: 600,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
  },
  close: {
    display: 'inline-flex',
    padding: 2,
    borderWidth: 0,
    borderRadius: 4,
    backgroundColor: 'transparent',
    color: colors.textSecondary,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
  },
});

/** Mounted once at the app root. */
export function ToastHost() {
  return (
    <Portal>
      <div {...sx(styles.host)}>
        <For each={toasts()}>
          {(item) => (
            <div
              role={item.bad ? 'alert' : 'status'}
              onKeyDown={(event) => event.key === 'Escape' && dismiss(item.id)}
              {...sx(styles.toast, item.bad && styles.bad)}
            >
              <span {...sx(styles.text)}>{item.text}</span>
              <Show when={item.retry}>
                {(retry) => (
                  <button
                    type="button"
                    onClick={() => {
                      dismiss(item.id);
                      retry()();
                    }}
                    {...sx(styles.action)}
                  >
                    重试
                  </button>
                )}
              </Show>
              <Show when={item.bad}>
                <button type="button" aria-label="关闭" onClick={() => dismiss(item.id)} {...sx(styles.close)}>
                  <Icon name="x" size={13} />
                </button>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Portal>
  );
}
