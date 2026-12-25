import * as stylex from '@stylexjs/stylex';

/**
 * The only token source. Values come from artboard/pipeline-design-system (pages/tokens.css, board
 * `sheet`). Colours are `light-dark(light, dark)`: the page follows the system through
 * `color-scheme`, and a manual choice only flips `color-scheme` on <html> (theme.ts). Uses live in
 * dev/tokenUses.ts; tokens.test.ts keeps the two in step.
 */
export const colors = stylex.defineVars({
  bg: 'light-dark(#f7f7f8, #111113)',
  bar: 'light-dark(#ffffff, #18181a)',
  surface: 'light-dark(#ffffff, #18181a)',
  surfaceRaised: 'light-dark(#ffffff, #222225)',
  fill: 'light-dark(#efeff1, #26262a)',
  separator: 'light-dark(#e4e4e7, #2c2c31)',
  separatorSoft: 'light-dark(#efeff1, #222226)',
  text: 'light-dark(#18181b, #ececee)',
  textSecondary: 'light-dark(#52525b, #a1a1aa)',
  textTertiary: 'light-dark(#6b6b74, #8f8f98)',
  gutter: 'light-dark(#8e8e98, #6a6a73)',
  accent: 'light-dark(#2d5bd2, #8aa6ff)',
  accentFill: 'light-dark(#eaf0fd, #1d2440)',
  accentLine: 'light-dark(#c5d4f7, #33407a)',
  primary: 'light-dark(#18181b, #ececee)',
  primaryLine: 'light-dark(#18181b, #ececee)',
  onPrimary: 'light-dark(#ffffff, #111113)',
  negative: 'light-dark(#c8323f, #f2727d)',
  negativeFill: 'light-dark(#fdf0f1, #2a1619)',
  negativeLine: 'light-dark(#f3c9cd, #4a2428)',
  negativeText: 'light-dark(#a3222f, #f6a8af)',
  positive: 'light-dark(#146c3f, #4fc98b)',
  positiveFill: 'light-dark(#e6f4ec, #13261c)',
  warning: 'light-dark(#9a6200, #e3be74)',
  warningFill: 'light-dark(#fbf1dc, #2a2316)',
  hit: 'light-dark(#fbe3a1, #5c4517)',
  series1: 'light-dark(#2d5bd2, #8aa6ff)',
  series2: 'light-dark(#0f8a83, #4cc7bd)',
  series3: 'light-dark(#a35fd6, #c39cf0)',
});

/** Log-only ANSI palette, apart from the semantic colours so a log never repaints the UI. */
export const ansi = stylex.defineVars({
  a0: 'light-dark(#1c1c23, #55555f)',
  a1: 'light-dark(#c42f40, #f2717c)',
  a2: 'light-dark(#18804d, #4ec98a)',
  a3: 'light-dark(#94650c, #e3c07a)',
  a4: 'light-dark(#3846c4, #8fa4ff)',
  a5: 'light-dark(#9b34b5, #d79bf0)',
  a6: 'light-dark(#0b7682, #78d5d8)',
  a7: 'light-dark(#575764, #dcdce3)',
  a8: 'light-dark(#6e6e7c, #6e6e7a)',
  a9: 'light-dark(#d6384a, #ff8b95)',
  a10: 'light-dark(#1d9a5d, #8fe0b4)',
  a11: 'light-dark(#a8730f, #f5d494)',
  a12: 'light-dark(#4651c9, #a9b8ff)',
  a13: 'light-dark(#ad44c7, #e6b8f7)',
  a14: 'light-dark(#0d8c99, #96e6e9)',
  a15: 'light-dark(#1c1c23, #f4f4f7)',
});

export const type = stylex.defineVars({
  fontUi: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  title: '600 18px/26px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
  heading: '600 14px/20px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
  body: '400 13px/20px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
  meta: '400 12px/16px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
  log: '400 12px/20px ui-monospace, SFMono-Regular, Menlo, monospace',
});

export const radius = stylex.defineVars({
  key: '4px',
  control: '6px',
  card: '10px',
  float: '10px',
});

export const size = stylex.defineVars({
  control: '28px',
  row: '32px',
  bar: '48px',
});

export const space = stylex.defineVars({
  card: '16px',
  s1: '4px',
  s2: '8px',
  s3: '12px',
  s4: '16px',
  s6: '24px',
  s8: '32px',
});

/** Light: a soft drop shadow. Dark: no shadow, a one-pixel line one step above the surface. */
export const depth = stylex.defineVars({
  float: '0 8px 24px light-dark(rgba(24, 24, 27, .08), transparent), 0 1px 2px light-dark(rgba(24, 24, 27, .06), transparent), 0 0 0 1px light-dark(transparent, #2c2c31)',
});

export const motion = stylex.defineVars({
  quick: '140ms cubic-bezier(.22, 1, .36, 1)',
  menu: '180ms cubic-bezier(.22, 1, .36, 1)',
  enter: '240ms cubic-bezier(.22, 1, .36, 1)',
});
