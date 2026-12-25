import * as stylex from '@stylexjs/stylex';
import type { ParsedLog } from '../../../src/ui/parse';
import { cleanLine, plain } from '../lib/format';
import { isStepLine, LINE, lineClass, lineElement, lineStyles, textNodes } from './lines';

/**
 * The log as DOM, appended in chunks of 256 lines. Each chunk is `content-visibility: auto`, so
 * the browser lays out only the chunks near the viewport; an off-screen chunk keeps its height
 * from `contain-intrinsic-size`, computed from the `type.log` line height read off the page.
 */
const CHUNK = 256;
const chunkStyle = stylex.create({ chunk: { contentVisibility: 'auto' } });
const CHUNK_CLASS = stylex.props(chunkStyle.chunk).className ?? '';
const HIT = stylex.props(lineStyles.hit).className ?? '';
const HIT_NOW = stylex.props(lineStyles.hit, lineStyles.hitNow).className ?? '';

export class LogDoc {
  lines: string[] = [];
  els: HTMLDivElement[] = [];
  private carry = '';
  private chunk: HTMLDivElement | null = null;
  private tail: HTMLDivElement | null = null;
  private errors = new Set<number>();
  private cur = -1;
  private sel = -1;
  readonly lineHeight: number;

  constructor(readonly box: HTMLElement) {
    this.lineHeight = parseFloat(getComputedStyle(box).lineHeight) || 20;
  }

  reset() {
    this.box.replaceChildren();
    this.lines = [];
    this.els = [];
    this.carry = '';
    this.chunk = null;
    this.tail = null;
    this.errors = new Set();
    this.cur = -1;
    this.sel = -1;
  }

  /** Re-derives one line's class from its state. */
  private paint(i: number) {
    const el = this.els[i];
    if (!el) return;
    el.className = lineClass(
      (isStepLine(this.lines[i]) ? LINE.step : 0) | (this.errors.has(i) ? LINE.err : 0) | (i === this.cur ? LINE.cur : 0) | (i === this.sel ? LINE.sel : 0),
    );
  }

  /** Appends raw output; a trailing partial line waits in `carry` for the rest. */
  append(text: string) {
    const parts = (this.carry + text).split('\n');
    this.carry = parts.pop() ?? '';
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      const line = cleanLine(part);
      const n = this.lines.length;
      this.lines.push(line);
      if (!this.chunk || n % CHUNK === 0) {
        this.chunk = document.createElement('div');
        this.chunk.className = CHUNK_CLASS;
        this.chunk.style.containIntrinsicSize = `auto ${CHUNK * this.lineHeight}px`;
        frag.append(this.chunk);
      }
      const el = lineElement(n + 1, line, isStepLine(line) ? LINE.step : 0);
      el.dataset.i = String(n);
      this.chunk.append(el);
      this.els.push(el);
    }
    this.tail?.remove();
    this.box.append(frag);
    this.tail = null;
    if (this.carry) {
      this.tail = lineElement(this.lines.length + 1, cleanLine(this.carry), 0);
      this.box.append(this.tail);
    }
  }

  text() {
    return this.lines.join('\n') + (this.carry ? `\n${this.carry}` : '');
  }

  mark(parsed: ParsedLog) {
    const before = this.errors;
    this.errors = new Set(parsed.errors.map((error) => error.line));
    for (const i of before) this.paint(i);
    for (const i of this.errors) this.paint(i);
  }

  /** The error the error navigation points at; -1 for none. */
  current(i: number) {
    const before = this.cur;
    this.cur = i;
    this.paint(before);
    this.paint(i);
  }

  /** The line a link points at; -1 for none. */
  select(i: number) {
    const before = this.sel;
    this.sel = i;
    this.paint(before);
    this.paint(i);
  }

  /** Marks the matches on one line, or restores it when `re` is null. */
  highlight(i: number, re: RegExp | null, now = false) {
    const tx = this.els[i]?.firstElementChild;
    if (!tx) return;
    if (!re) {
      tx.replaceChildren(...textNodes(this.lines[i]));
      return;
    }
    const text = plain(this.lines[i]);
    const nodes: Node[] = [];
    let at = 0;
    re.lastIndex = 0;
    for (let m = re.exec(text); m && m[0]; m = re.exec(text)) {
      nodes.push(document.createTextNode(text.slice(at, m.index)));
      const mark = document.createElement('mark');
      mark.className = now && !at ? HIT_NOW : HIT;
      mark.textContent = m[0];
      nodes.push(mark);
      at = m.index + m[0].length;
    }
    nodes.push(document.createTextNode(text.slice(at)));
    tx.replaceChildren(...nodes);
  }

  /** First line at or below `top`. Rows in an off-screen chunk have no layout, so chunks are searched first. */
  firstVisible(top: number) {
    const chunks = this.box.children as HTMLCollectionOf<HTMLElement>;
    if (!this.els.length) return 0;
    let lo = 0;
    let hi = chunks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (chunks[mid].offsetTop <= top) lo = mid;
      else hi = mid - 1;
    }
    const chunk = chunks[lo];
    const rows = chunk.children as HTMLCollectionOf<HTMLElement>;
    // A contained chunk is its rows' offsetParent, so their offsets are relative to it.
    const rowTop = (row: HTMLElement) => (row.offsetParent === chunk ? chunk.offsetTop + row.offsetTop : row.offsetTop);
    let a = 0;
    let b = rows.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (rowTop(rows[m]) + rows[m].offsetHeight <= top) a = m + 1;
      else b = m;
    }
    return rows[a]?.dataset.i != null ? Number(rows[a].dataset.i) : 0;
  }
}
