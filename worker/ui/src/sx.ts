import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';

export type Styles = StyleXStyles | false | null | undefined | readonly Styles[];

/** `stylex.props` under Solid's attribute names. */
export function sx(...styles: Styles[]) {
  const { className, style } = stylex.props(...styles);
  return { class: className, style };
}
