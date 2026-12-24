/** Base styles: tokens, controls, log lines. View styles live in views.css.ts. */
export const BASE_CSS = String.raw`/* Tokens: dark values are the previous viewer's, light values were chosen on artboard/ci-log-viewer round 3. */
:root, [data-appearance="light"] {
  color-scheme: light;
  --bg: #fbfbfc; --bar: #f4f4f7; --nav: #f7f7f9; --raise: #ffffff; --hover: #ebebf1; --sel: #eeeef5; --step-bg: #f2f2f6; --row-hover: #f3f3f7; --card: #ffffff;
  --line: #dddde5; --line-soft: #ebebf0; --ink: #1c1c23; --dim: #575764; --faint: #6e6e7c; --gutter: #b3b3bf;
  --accent: #4651c9; --accent-bg: #ebecfd; --accent-line: #c8ccf6;
  --ok: #18804d; --warn: #94650c; --bad: #c42f40; --info: #0b7682; --info-under: #0b768255;
  --bad-bg: #fdedef; --bad-line: #f1c3c9; --bad-ink: #a72636; --bad-card: #fffafa; --bad-sep: #f6dde0; --bad-cur: #f8d5da;
  --warn-bg: #fbf0d9; --ok-bg: #e2f3e9; --ok-ring: #18804d22; --warn-ring: #94650c22; --hit: #f6dd9b;
  --pop: #ffffff; --pop-line: #dcdce4; --shadow-c: #1c1c2329;
  --a0: #1c1c23; --a1: #c42f40; --a2: #18804d; --a3: #94650c; --a4: #3846c4; --a5: #9b34b5; --a6: #0b7682; --a7: #575764;
  --a8: #6e6e7c; --a9: #d6384a; --a10: #1d9a5d; --a11: #a8730f; --a12: #4651c9; --a13: #ad44c7; --a14: #0d8c99; --a15: #1c1c23;
}
[data-appearance="dark"] {
  color-scheme: dark;
  --bg: #0e0e12; --bar: #17171d; --nav: #111117; --raise: #1d1d25; --hover: #22222b; --sel: #191921; --step-bg: #14141b; --row-hover: #15151c; --card: #121218;
  --line: #272730; --line-soft: #1e1e27; --ink: #dcdce3; --dim: #8a8a96; --faint: #5c5c68; --gutter: #45454f;
  --accent: #9aa4ff; --accent-bg: #262636; --accent-line: #3a3a55;
  --ok: #4ec98a; --warn: #e3c07a; --bad: #f2717c; --info: #78d5d8; --info-under: #78d5d855;
  --bad-bg: #2a1619; --bad-line: #4a2428; --bad-ink: #f4a7ae; --bad-card: #141015; --bad-sep: #2a1a1e; --bad-cur: #3a1d22;
  --warn-bg: #2a2416; --ok-bg: #14261d; --ok-ring: #4ec98a22; --warn-ring: #e3c07a22; --hit: #5c4517;
  --pop: #1b1b23; --pop-line: #33333f; --shadow-c: #00000080;
  --a0: #55555f; --a1: #f2717c; --a2: #4ec98a; --a3: #e3c07a; --a4: #8fa4ff; --a5: #d79bf0; --a6: #78d5d8; --a7: #dcdce3;
  --a8: #6e6e7a; --a9: #ff8b95; --a10: #8fe0b4; --a11: #f5d494; --a12: #a9b8ff; --a13: #e6b8f7; --a14: #96e6e9; --a15: #f4f4f7;
}
:root { --mono: ui-monospace, SFMono-Regular, Menlo, monospace; --r: 6px; --lh: 19px }
* { box-sizing: border-box }
[hidden] { display: none !important }
html, body { height: 100%; margin: 0; background: var(--bg); color: var(--ink); font: 12px/1.5 var(--mono) }
button { font: inherit; color: inherit }
a { color: inherit }
.app { display: flex; flex-direction: column; height: 100% }
.grow { flex: 1 }
.top { flex: none; display: flex; align-items: center; gap: 10px; height: 48px; padding: 0 14px; background: var(--bar); border-bottom: 1px solid var(--line); min-width: 0 }
.top .repo, .top .sha { color: var(--faint); white-space: nowrap } .top .pr { font-weight: 600; text-decoration: none }
.top .title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; max-width: 420px }
.chip { display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 7px; border-radius: 999px; background: var(--raise); color: var(--dim); font-size: 11px; white-space: nowrap; border: 0; cursor: default }
button.chip { cursor: pointer }
.chip.bad { background: var(--bad-bg); color: var(--bad-ink) } .chip.warn { background: var(--warn-bg); color: var(--warn) } .chip.ok { background: var(--ok-bg); color: var(--ok) }
.btn { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--r); background: var(--raise); font-size: 11.5px; cursor: pointer; white-space: nowrap; text-decoration: none }
.btn:hover { background: var(--hover) } .btn:disabled { opacity: .45; cursor: default }
.btn.ghost { background: transparent; border-color: transparent; color: var(--dim) } .btn.ghost:hover { background: var(--hover); color: var(--ink) }
.btn.primary { background: var(--accent-bg); border-color: var(--accent-line); color: var(--accent) }
.btn.danger { background: var(--bad-bg); border-color: var(--bad-line); color: var(--bad-ink) }
.btn.on { background: var(--accent-bg); border-color: var(--accent-line); color: var(--accent) }
.split { display: inline-flex } .split .btn:first-child { border-radius: var(--r) 0 0 var(--r) } .split .btn:last-child { border-left: 0; border-radius: 0 var(--r) var(--r) 0; padding: 0 6px }
.kbd { display: inline-flex; align-items: center; height: 16px; padding: 0 4px; border: 1px solid var(--line); border-radius: 4px; color: var(--faint); font-size: 10px }
.icon { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: var(--r); background: transparent; color: var(--dim); cursor: pointer }
.icon:hover { background: var(--hover); color: var(--ink) }
svg.i { width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none }
.dot.failure { background: var(--bad) } .dot.success { background: var(--ok) }
.dot.running { background: var(--warn); box-shadow: 0 0 0 3px var(--warn-ring) }
.dot.queued, .dot.pending { background: transparent; border: 1.5px dashed var(--dim) }
.dot.skipped, .dot.cancelled { background: transparent; border: 1.5px solid var(--faint) }
.sep { width: 1px; height: 18px; background: var(--line); flex: none }
.live { display: inline-flex; align-items: center; gap: 6px; color: var(--ok); font-size: 11px; white-space: nowrap }
.live::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px var(--ok-ring) }
.done-time { color: var(--dim); font-size: 11px; white-space: nowrap }
.note { color: var(--faint); font-size: 11px }
/* popover menu and toast */
.pop { position: fixed; z-index: 20; min-width: 240px; padding: 4px; background: var(--pop); border: 1px solid var(--pop-line); border-radius: 8px; box-shadow: 0 12px 32px var(--shadow-c) }
.pop .mi { display: flex; align-items: center; gap: 9px; width: 100%; height: 30px; padding: 0 10px; border: 0; border-radius: 5px; background: transparent; font-size: 12px; text-align: left; cursor: pointer; white-space: nowrap; text-decoration: none }
.pop .mi:hover, .pop .mi:focus-visible { background: var(--hover); outline: none } .pop .mi:disabled { opacity: .45; cursor: default }
.pop .mi .r { margin-left: auto; padding-left: 16px; color: var(--faint); font-size: 11px } .pop .mi.warn { color: var(--bad-ink) }
.pop .hr { height: 1px; margin: 4px 0; background: var(--line) } .pop .cap { padding: 6px 10px 4px; color: var(--faint); font-size: 10.5px }
.toast { position: fixed; z-index: 30; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: var(--pop); border: 1px solid var(--pop-line); border-radius: 8px; box-shadow: 0 10px 26px var(--shadow-c); font-size: 11.5px }
.toast.bad { border-color: var(--bad-line); color: var(--bad-ink) }
/* log lines */
.log { font-size: 12px; line-height: var(--lh) }
.chunk { content-visibility: auto }
.ln { display: flex; min-height: var(--lh); white-space: pre; padding-right: 12px }
.wrap .ln { white-space: pre-wrap; word-break: break-all }
.ln::before { content: attr(data-n); flex: none; width: 56px; padding-right: 12px; text-align: right; color: var(--gutter); user-select: none; cursor: pointer }
.ln:hover { background: var(--row-hover) } .ln:hover::before { color: var(--accent) }
.ln .tx { flex: 1; min-width: 0 }
.ln.step { background: var(--step-bg); color: var(--dim); font-weight: 600 }
.ln.err { background: var(--bad-bg) } .ln.err .tx { color: var(--bad-ink) } .ln.err::before { color: var(--bad); box-shadow: inset -2px 0 0 var(--bad) }
.ln.cur { background: var(--bad-cur) } .ln.sel { background: var(--accent-bg) } .ln.sel::before { color: var(--accent) }
.ln mark { background: var(--hit); color: inherit; border-radius: 2px } .ln mark.now { outline: 1.5px solid var(--warn) }
.gi { color: var(--bg) } .b { font-weight: 700 } .d { opacity: .7 } .u { text-decoration: underline }
.f0{color:var(--a0)}.g0{background:var(--a0)}
.f1{color:var(--a1)}.g1{background:var(--a1)}
.f2{color:var(--a2)}.g2{background:var(--a2)}
.f3{color:var(--a3)}.g3{background:var(--a3)}
.f4{color:var(--a4)}.g4{background:var(--a4)}
.f5{color:var(--a5)}.g5{background:var(--a5)}
.f6{color:var(--a6)}.g6{background:var(--a6)}
.f7{color:var(--a7)}.g7{background:var(--a7)}
.f8{color:var(--a8)}.g8{background:var(--a8)}
.f9{color:var(--a9)}.g9{background:var(--a9)}
.f10{color:var(--a10)}.g10{background:var(--a10)}
.f11{color:var(--a11)}.g11{background:var(--a11)}
.f12{color:var(--a12)}.g12{background:var(--a12)}
.f13{color:var(--a13)}.g13{background:var(--a13)}
.f14{color:var(--a14)}.g14{background:var(--a14)}
.f15{color:var(--a15)}.g15{background:var(--a15)}
`;
