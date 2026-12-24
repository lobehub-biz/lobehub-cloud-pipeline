/** Overview and log view styles, as drawn on artboard/ci-log-viewer. */
export const VIEWS_CSS = String.raw`/* overview */
.body { flex: 1; overflow: auto; padding: 22px 16px 60px }
.col { max-width: 1060px; margin: 0 auto }
.sum { display: flex; align-items: baseline; gap: 12px; margin-bottom: 16px }
.sum h1 { margin: 0; font-size: 16px; font-weight: 600 } .sum h1.bad { color: var(--bad-ink) } .sum h1.ok { color: var(--ok) }
.sum .meta { color: var(--dim); font-size: 11.5px }
.sec { margin: 18px 0 10px; color: var(--faint); font-size: 11px; letter-spacing: .04em }
.fc { margin-bottom: 14px; border: 1px solid var(--bad-line); border-radius: 10px; background: var(--bad-card); overflow: hidden }
.fh { display: flex; align-items: center; gap: 10px; padding: 10px 12px 10px 14px; border-bottom: 1px solid var(--bad-sep) }
.fh b { font-size: 13px } .fh .meta { color: var(--dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.why { padding: 10px 14px 4px; color: var(--bad-ink); font-size: 12.5px }
.ex { margin: 6px 12px 12px; padding: 4px 0; border: 1px solid var(--line-soft); border-radius: 7px; background: var(--bg); overflow: hidden }
.ex .ln::before { width: 52px }
.acts { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 12px }
.rc { margin-bottom: 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); overflow: hidden }
.rh { display: flex; align-items: center; gap: 10px; padding: 9px 12px 9px 14px }
.rh b { font-size: 12.5px } .rh .meta { color: var(--dim); font-size: 11px }
.tail:empty { display: none }
.tail { padding: 4px 0; border-top: 1px solid var(--line-soft); background: var(--bg) }
.tail .ln::before { content: ""; width: 20px }
.tail .ln:last-child .tx::after { content: "\258D"; margin-left: 2px; color: var(--warn) }
.chips { display: flex; flex-wrap: wrap; gap: 6px }
.empty { padding: 60px 0; color: var(--faint); text-align: center }
/* log view */
.pills { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden }
.pill { display: inline-flex; align-items: center; gap: 7px; height: 26px; padding: 0 10px; border: 1px solid var(--line); border-radius: 999px; background: transparent; color: var(--dim); font-size: 11.5px; cursor: pointer; white-space: nowrap }
.pill:hover { color: var(--ink) } .pill.on { border-color: var(--bad-line); background: var(--bad-bg); color: var(--ink) }
.pill.on.neutral { border-color: var(--accent-line); background: var(--accent-bg) }
.tb { flex: none; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 10px 0 16px; border-bottom: 1px solid var(--line); background: var(--bar); min-width: 0 }
.tb b { font-size: 13px; white-space: nowrap } .tb .meta { color: var(--dim); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0 }
.tb .meta a { color: var(--accent); text-decoration: none }
.find { flex: none; display: flex; align-items: center; gap: 8px; padding: 7px 14px; border-bottom: 1px solid var(--line); background: var(--bar) }
.find input { flex: 1; min-width: 0; height: 26px; padding: 0 9px; border: 1px solid var(--line); border-radius: var(--r); background: var(--bg); color: var(--ink); font: inherit; outline: none }
.find input:focus { border-color: var(--accent-line) } .find .hits { min-width: 60px; color: var(--dim); font-size: 11px; text-align: right }
.steprow { flex: none; display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 14px; border-bottom: 1px solid var(--line-soft); background: var(--step-bg); color: var(--dim); font-size: 11.5px }
.steprow b { color: var(--ink) } .steprow .r { margin-left: auto; display: flex; gap: 10px }
.exit-bad { color: var(--bad) } .exit-ok { color: var(--ok) }
.logwrap { flex: 1; position: relative; min-height: 0 }
.scroller { position: absolute; inset: 0 12px 0 0; overflow: auto; padding: 4px 0 40px }
.ruler { position: absolute; top: 0; right: 0; bottom: 0; width: 12px; background: var(--nav); border-left: 1px solid var(--line-soft) }
.ruler i { position: absolute; right: 3px; width: 6px; height: 3px; border-radius: 1px; background: var(--bad); cursor: pointer }
.errnav { position: absolute; right: 26px; top: 10px; display: flex; align-items: center; gap: 4px; padding: 3px 4px 3px 10px; border: 1px solid var(--bad-line); border-radius: 999px; background: var(--bad-card); color: var(--bad-ink); font-size: 11px; box-shadow: 0 6px 18px var(--shadow-c) }
.errnav .icon { width: 22px; height: 22px }
.latest { position: absolute; right: 26px; bottom: 16px; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px; border: 1px solid var(--line); border-radius: 999px; background: var(--raise); font-size: 11.5px; cursor: pointer; box-shadow: 0 6px 18px var(--shadow-c) }
.status { flex: none; display: flex; align-items: center; gap: 14px; height: 26px; padding: 0 14px; border-top: 1px solid var(--line); background: var(--bar); color: var(--faint); font-size: 10.5px }
.banner { flex: none; display: flex; align-items: center; gap: 10px; padding: 7px 14px; background: var(--warn-bg); color: var(--warn); font-size: 11.5px }
.wait { display: flex; justify-content: center; padding-top: 40px }
.tlc { width: 640px; max-width: calc(100% - 32px); padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card) }
.tlc h4 { margin: 0 0 10px; font-size: 12.5px }
.st { display: grid; grid-template-columns: 18px 1fr auto; gap: 2px 10px; align-items: start; padding: 5px 0; color: var(--dim); font-size: 11.5px }
.st .m { display: flex; justify-content: center; padding-top: 4px } .st .t { color: var(--faint); font-size: 10.5px; font-variant-numeric: tabular-nums }
.st.done { color: var(--faint) } .st.now { color: var(--ink) } .st .sub { grid-column: 2 / 4; color: var(--faint); font-size: 10.5px } .st.now .sub { color: var(--dim) }
@media (max-width: 820px) {
  .top .title, .top .branch, .top .chip, .top .live, .top .done-time, .tb .meta, .pills .pill:not(.on) { display: none }
  .tb .btn .lbl { display: none }
}
`;
