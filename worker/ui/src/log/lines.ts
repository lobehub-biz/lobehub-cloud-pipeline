import * as stylex from '@stylexjs/stylex';
import { ansiSegments } from '../lib/ansi';
import { plain } from '../lib/format';
import { ansi, colors, type } from '../tokens.stylex';

/**
 * Log lines as plain DOM: a log can run to hundreds of thousands of lines, so each line is one
 * element whose number is drawn by `::before` from `data-n`, and its text is a few spans. The
 * failure card's excerpt and the log page share this renderer.
 */
export const lineStyles = stylex.create({
  /** Lines inherit `white-space` from here: `pre`, or `pre-wrap` with `wrap`. */
  log: { font: type.log, color: colors.text, whiteSpace: 'pre' },
  wrap: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
  line: {
    display: 'flex',
    paddingInlineEnd: 12,
    backgroundColor: { default: null, ':hover': `color-mix(in srgb, ${colors.fill} 60%, transparent)` },
    '::before': {
      content: 'attr(data-n)',
      flexShrink: 0,
      width: 56,
      paddingInlineEnd: 12,
      textAlign: 'end',
      color: colors.gutter,
      userSelect: 'none',
      cursor: 'pointer',
    },
  },
  /** The text: one flex item, so coloured runs flow and wrap as one line. */
  text: { flex: 1, minWidth: 0 },
  step: { backgroundColor: colors.fill, color: colors.textSecondary, fontWeight: 600 },
  err: {
    backgroundColor: colors.negativeFill,
    color: colors.negativeText,
    '::before': { color: colors.negative, boxShadow: `inset -2px 0 0 ${colors.negative}` },
  },
  /** Board c-card2-quiet: red only on the error line's number and text, no fill. */
  errQuiet: { color: colors.negativeText, '::before': { color: colors.negative } },
  cur: { backgroundColor: `color-mix(in srgb, ${colors.negative} 18%, ${colors.negativeFill})` },
  sel: { backgroundColor: colors.accentFill, '::before': { color: colors.accent } },
  hit: { backgroundColor: colors.hit, color: 'inherit', borderRadius: 2 },
  hitNow: { outline: `1.5px solid ${colors.warning}` },
});

const tones = stylex.create({
  f0: { color: ansi.a0 }, f1: { color: ansi.a1 }, f2: { color: ansi.a2 }, f3: { color: ansi.a3 },
  f4: { color: ansi.a4 }, f5: { color: ansi.a5 }, f6: { color: ansi.a6 }, f7: { color: ansi.a7 },
  f8: { color: ansi.a8 }, f9: { color: ansi.a9 }, f10: { color: ansi.a10 }, f11: { color: ansi.a11 },
  f12: { color: ansi.a12 }, f13: { color: ansi.a13 }, f14: { color: ansi.a14 }, f15: { color: ansi.a15 },
  g0: { backgroundColor: ansi.a0 }, g1: { backgroundColor: ansi.a1 }, g2: { backgroundColor: ansi.a2 }, g3: { backgroundColor: ansi.a3 },
  g4: { backgroundColor: ansi.a4 }, g5: { backgroundColor: ansi.a5 }, g6: { backgroundColor: ansi.a6 }, g7: { backgroundColor: ansi.a7 },
  g8: { backgroundColor: ansi.a8 }, g9: { backgroundColor: ansi.a9 }, g10: { backgroundColor: ansi.a10 }, g11: { backgroundColor: ansi.a11 },
  g12: { backgroundColor: ansi.a12 }, g13: { backgroundColor: ansi.a13 }, g14: { backgroundColor: ansi.a14 }, g15: { backgroundColor: ansi.a15 },
  /** Background without a foreground: the text takes the page colour so it stays readable. */
  inverse: { color: colors.bg },
  bold: { fontWeight: 700 },
  dim: { opacity: 0.7 },
  underline: { textDecoration: 'underline' },
});

const classOf = new Map<string, string>();

/** Text nodes and coloured spans for one line of output. */
export function textNodes(text: string): Node[] {
  if (!text) return [document.createTextNode(' ')];
  return ansiSegments(text).map((seg) => {
    if (seg.fg < 0 && seg.bg < 0 && !seg.bold && !seg.dim && !seg.underline) return document.createTextNode(seg.text);
    const key = `${seg.fg}.${seg.bg}.${+seg.bold}${+seg.dim}${+seg.underline}`;
    let cls = classOf.get(key);
    if (cls === undefined) {
      cls = stylex.props(
        seg.fg >= 0 && tones[`f${seg.fg}` as keyof typeof tones],
        seg.bg >= 0 && tones[`g${seg.bg}` as keyof typeof tones],
        seg.bg >= 0 && seg.fg < 0 && tones.inverse,
        seg.bold && tones.bold,
        seg.dim && tones.dim,
        seg.underline && tones.underline,
      ).className ?? '';
      classOf.set(key, cls);
    }
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = seg.text;
    return span;
  });
}

/**
 * A line's state as one bit set. Its class string comes from a single `stylex.props` call, so
 * StyleX resolves the conflicts between states (an error line's gutter colour over the default).
 */
export const LINE = { step: 1, err: 2, errQuiet: 4, cur: 8, sel: 16 } as const;
const lineClasses = new Map<number, string>();

export function lineClass(state: number) {
  let cls = lineClasses.get(state);
  if (cls === undefined) {
    cls = stylex.props(
      lineStyles.line,
      (state & LINE.step) !== 0 && lineStyles.step,
      (state & LINE.err) !== 0 && lineStyles.err,
      (state & LINE.errQuiet) !== 0 && lineStyles.errQuiet,
      (state & LINE.cur) !== 0 && lineStyles.cur,
      (state & LINE.sel) !== 0 && lineStyles.sel,
    ).className ?? '';
    lineClasses.set(state, cls);
  }
  return cls;
}

const TEXT = stylex.props(lineStyles.text).className ?? '';

export function isStepLine(text: string) {
  return /^===== /.test(plain(text));
}

export function lineElement(n: number | string, text: string, state: number): HTMLDivElement {
  const el = document.createElement('div');
  el.className = lineClass(state);
  el.dataset.n = String(n);
  const tx = document.createElement('span');
  tx.className = TEXT;
  tx.append(...textNodes(text));
  el.append(tx);
  return el;
}
