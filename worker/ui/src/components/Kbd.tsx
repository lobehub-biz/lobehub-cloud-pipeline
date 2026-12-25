import * as stylex from '@stylexjs/stylex';
import type { JSX } from 'solid-js';
import { sx } from '../sx';
import { colors, radius, type } from '../tokens.stylex';

const styles = stylex.create({
  kbd: {
    display: 'inline-flex',
    alignItems: 'center',
    height: 18,
    paddingInline: 4,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.key,
    color: colors.textTertiary,
    font: type.meta,
    fontFamily: type.fontMono,
  },
});

export function Kbd(props: { children: JSX.Element }) {
  return <kbd {...sx(styles.kbd)}>{props.children}</kbd>;
}
