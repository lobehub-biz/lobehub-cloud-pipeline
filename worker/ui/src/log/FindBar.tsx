import * as stylex from '@stylexjs/stylex';
import { createEffect, Show, type Accessor } from 'solid-js';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { sx } from '../sx';
import { colors, depth, radius, size, type } from '../tokens.stylex';

/**
 * Board c-find-float: 440 wide at the log's top right. Searches as you type; Enter and ⇧Enter
 * step through matches, Esc closes. No match turns the count and the border red; a broken regular
 * expression says so where the count goes.
 */
export type FindController = {
  open: Accessor<boolean>;
  query: Accessor<string>;
  caseSensitive: Accessor<boolean>;
  regex: Accessor<boolean>;
  hits: Accessor<number[]>;
  hit: Accessor<number>;
  invalid: Accessor<boolean>;
  show: () => void;
  close: () => void;
  input: (value: string) => void;
  toggleCase: () => void;
  toggleRegex: () => void;
  step: (by: number) => void;
};

const styles = stylex.create({
  bar: {
    position: 'absolute',
    insetInlineEnd: 26,
    top: 10,
    zIndex: 3,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    width: 440,
    maxWidth: 'calc(100% - 40px)',
    padding: 6,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.float,
    boxShadow: depth.float,
  },
  field: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    height: size.control,
    paddingInline: '9px 6px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: colors.separator, ':focus-within': colors.accent },
    borderRadius: radius.control,
    backgroundColor: colors.bg,
    color: colors.textSecondary,
    boxShadow: { default: null, ':focus-within': `0 0 0 3px ${colors.accentFill}` },
  },
  fieldBad: { borderColor: { default: colors.negative, ':focus-within': colors.negative } },
  input: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    borderWidth: 0,
    outline: 'none',
    backgroundColor: 'transparent',
    color: colors.text,
    font: type.log,
  },
  count: { color: colors.textSecondary, font: type.meta, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  countBad: { color: colors.negativeText },
  square: { width: size.control, paddingInline: 0, fontFamily: type.fontMono },
});

export function FindBar(props: { find: FindController }) {
  let input!: HTMLInputElement;
  const find = props.find;
  createEffect(() => {
    if (!find.open()) return;
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  });
  const missing = () => Boolean(find.query()) && !find.invalid() && !find.hits().length;
  return (
    <Show when={find.open()}>
      <div role="search" {...sx(styles.bar)}>
        <label {...sx(styles.field, (missing() || find.invalid()) && styles.fieldBad)}>
          <Icon name="search" size={13} />
          <input
            ref={input}
            type="text"
            aria-label="在日志中查找"
            spellcheck={false}
            autocomplete="off"
            value={find.query()}
            onInput={(event) => find.input(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                find.step(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                find.close();
              }
            }}
            {...sx(styles.input)}
          />
          <span aria-live="polite" {...sx(styles.count, (missing() || find.invalid()) && styles.countBad)}>
            {find.invalid() ? '正则有误' : find.query() ? `${find.hits().length ? find.hit() + 1 : 0} / ${find.hits().length}` : ''}
          </span>
        </label>
        <Button variant="toggle" on={find.caseSensitive()} label="区分大小写" xstyle={styles.square} onClick={find.toggleCase}>Aa</Button>
        <Button variant="toggle" on={find.regex()} label="正则" xstyle={styles.square} onClick={find.toggleRegex}>.*</Button>
        <Button variant="ghost" icon="up" label="上一个" onClick={() => find.step(-1)} />
        <Button variant="ghost" icon="down" label="下一个" onClick={() => find.step(1)} />
        <Button variant="ghost" icon="x" label="关闭查找" onClick={find.close} />
      </div>
    </Show>
  );
}
