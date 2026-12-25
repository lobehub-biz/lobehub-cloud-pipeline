/** SGR colour state of one run of text; -1 is the default colour. Palette indexes 0–15. */
export type Segment = { text: string; fg: number; bg: number; bold: boolean; dim: boolean; underline: boolean };

export function ansiSegments(text: string): Segment[] {
  const out: Segment[] = [];
  const re = /\u001b\[([0-9;?]*)([A-Za-z])/g;
  let state = { fg: -1, bg: -1, bold: false, dim: false, underline: false };
  let last = 0;
  const push = (part: string) => {
    if (part) out.push({ text: part, ...state });
  };
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(text.slice(last, m.index));
    last = re.lastIndex;
    if (m[2] !== 'm') continue;
    const codes = m[1] === '' ? [0] : m[1].split(';').map(Number);
    state = { ...state };
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) state = { fg: -1, bg: -1, bold: false, dim: false, underline: false };
      else if (c === 1) state.bold = true;
      else if (c === 2) state.dim = true;
      else if (c === 22) state.bold = state.dim = false;
      else if (c === 4) state.underline = true;
      else if (c === 24) state.underline = false;
      else if (c >= 30 && c <= 37) state.fg = c - 30;
      else if (c >= 90 && c <= 97) state.fg = c - 82;
      else if (c === 39) state.fg = -1;
      else if (c >= 40 && c <= 47) state.bg = c - 40;
      else if (c >= 100 && c <= 107) state.bg = c - 92;
      else if (c === 49) state.bg = -1;
      else if ((c === 38 || c === 48) && codes[i + 1] === 5) {
        const n = codes[i + 2];
        if (n < 16) {
          if (c === 38) state.fg = n;
          else state.bg = n;
        }
        i += 2;
      } else if ((c === 38 || c === 48) && codes[i + 1] === 2) i += 4;
    }
  }
  push(text.slice(last));
  return out;
}
