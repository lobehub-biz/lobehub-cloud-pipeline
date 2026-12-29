import * as stylex from '@stylexjs/stylex';
import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { PoolReport, PoolRow, RangeKey } from '../../../src/reportTypes';
import { Button } from '../components/Button';
import { closeMenu } from '../components/Menu';
import { ThemeButton } from '../components/ThemeButton';
import { AppShell, Crumb, Grow } from '../layout/AppShell';
import { dur } from '../lib/format';
import { sx } from '../sx';
import { cycleAppearance } from '../theme';
import { colors, radius, size, space, type } from '../tokens.stylex';

/**
 * `/pools`, board rep-bc2 with c-pool-rate: totals, then each day's share per pool (one chart,
 * full width), then one card per pool whose big number is its success rate, then which pool each
 * job landed on. Series colours mean pools and nothing else. Red marks a success rate under 90%
 * and more than 5 timeouts a week; both thresholds are a starting point until real data says otherwise.
 */
const NARROW = '@media (max-width: 1023px)';
const RANGES: { key: RangeKey; label: string; days: number }[] = [
  { key: '24h', label: '24 小时', days: 1 },
  { key: '7d', label: '7 天', days: 7 },
  { key: '30d', label: '30 天', days: 30 },
];
const LOW_RATE = 0.9;
const TIMEOUTS_PER_WEEK = 5;
const CHART_HEIGHT = 240;
const BAR_MAX = 48;

const styles = stylex.create({
  segments: {
    display: 'inline-flex',
    flexShrink: 0,
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.control,
  },
  segment: {
    height: `calc(${size.control} - 2px)`,
    paddingInline: 10,
    borderWidth: 0,
    borderInlineStartWidth: { default: 1, ':first-child': 0 },
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.separator,
    backgroundColor: { default: 'transparent', ':hover': colors.fill },
    color: colors.textSecondary,
    font: type.body,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.accent}` },
    outlineOffset: -2,
  },
  segmentOn: { backgroundColor: { default: colors.accentFill, ':hover': colors.accentFill }, color: colors.accent },
  dates: { color: colors.textTertiary, fontFamily: type.fontMono, whiteSpace: 'nowrap', display: { default: 'inline', [NARROW]: 'none' } },
  scroll: { flex: 1, minWidth: 0, overflowY: 'auto' },
  body: { padding: `${space.s6} ${space.s6} ${space.s8}` },
  strip: {
    display: 'grid',
    gridTemplateColumns: { default: 'repeat(7, minmax(0, 1fr))', [NARROW]: 'repeat(3, minmax(0, 1fr))' },
    marginBottom: space.s4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.card,
  },
  stat: {
    paddingBlock: 12,
    paddingInline: space.s4,
    // The first cell of each row has no divider: one row of six, or two rows of three when narrow.
    borderInlineStartWidth: { default: 1, ':first-child': 0, [NARROW]: { default: 1, ':nth-child(3n+1)': 0 } },
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.separatorSoft,
  },
  statValue: { display: 'block', font: `500 20px/28px ${type.fontMono}`, fontVariantNumeric: 'tabular-nums' },
  label: { color: colors.textSecondary, font: type.meta },
  faint: { color: colors.textTertiary, font: type.meta },
  pending: { marginBottom: space.s4, paddingBlock: 8, paddingInline: space.s4, borderRadius: radius.control, backgroundColor: colors.warningFill, color: colors.warning },
  panel: {
    marginBottom: space.s4,
    paddingBlock: 14,
    paddingInline: space.s4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.card,
  },
  panelTitle: { margin: 0, font: type.heading },
  panelSub: { margin: '2px 0 10px', color: colors.textTertiary, font: type.meta },
  legend: { display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 8, color: colors.textSecondary, font: type.meta },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: 6 },
  swatch: { display: 'inline-block', flexShrink: 0, width: 8, height: 8, borderRadius: 2 },
  swatchLarge: { width: 10, height: 10 },
  cards: { display: 'grid', gridTemplateColumns: { default: 'repeat(3, minmax(0, 1fr))', [NARROW]: 'minmax(0, 1fr)' }, gap: space.s4, marginBottom: space.s4 },
  card: { padding: space.s4, backgroundColor: colors.surface, borderWidth: 1, borderStyle: 'solid', borderColor: colors.separator, borderRadius: radius.card },
  cardHead: { display: 'flex', alignItems: 'center', gap: space.s2, margin: `0 0 ${space.s3}`, font: type.heading },
  big: { font: `500 24px/32px ${type.fontMono}`, fontVariantNumeric: 'tabular-nums' },
  bad: { color: colors.negativeText },
  facts: { display: 'grid', gridTemplateColumns: '1fr auto', gap: '6px 12px', margin: `${space.s3} 0 0`, font: type.meta },
  term: { color: colors.textSecondary },
  value: { margin: 0, fontFamily: type.fontMono, fontVariantNumeric: 'tabular-nums', textAlign: 'end' },
  tableWrap: { overflowX: 'auto' },
  table: { width: '100%', minWidth: 720, borderCollapse: 'collapse', font: type.body },
  th: { paddingBottom: 6, color: colors.textTertiary, font: type.meta, fontWeight: 400, textAlign: 'end', whiteSpace: 'nowrap' },
  td: {
    height: size.row,
    padding: 0,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: colors.separatorSoft,
    fontFamily: type.fontMono,
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'end',
    whiteSpace: 'nowrap',
  },
  start: { textAlign: 'start' },
  cell: { width: 110 },
  zero: { color: colors.textTertiary },
  bar: { display: 'inline-block', height: 6, marginInlineStart: 6, borderRadius: 2, verticalAlign: 'middle' },
  poolHead: { display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, fontFamily: type.fontUi },
  empty: { paddingBlock: 60, color: colors.textTertiary, textAlign: 'center' },
});

const SERIES = [colors.series1, colors.series2, colors.series3];
const series = (index: number) => SERIES[index % SERIES.length];
const percent = (rate: number | null) => (rate == null ? '—' : rate === 1 ? '100%' : `${(rate * 100).toFixed(1)}%`);
const time = (ms: number | null) => (ms == null ? '—' : dur(ms));
const usd = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortDay = (day: string) => day.slice(5);

async function load(range: RangeKey): Promise<PoolReport> {
  const res = await fetch(`/pools/state?range=${range}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

/** Every day's pools stacked to 100%, the day's attempts under its bar. */
function Chart(props: { report: PoolReport }) {
  let box!: HTMLDivElement;
  const [width, setWidth] = createSignal(0);
  onMount(() => {
    // Next frame: drawing the SVG at the new width inside the callback resizes the box again.
    let frame = 0;
    const observer = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWidth(Math.floor(entry.contentRect.width)));
    });
    observer.observe(box);
    onCleanup(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    });
  });
  // Every bar's position depends on the width and the report: a change to either draws it anew.
  const view = createMemo(() => (width() ? { w: width(), report: props.report } : null));
  return (
    <div ref={box}>
      <Show when={view()} keyed>
        {({ w, report }) => {
          const plot = CHART_HEIGHT - 44;
          const bar = Math.min(64, ((w - 60) / Math.max(1, report.days.length)) * 0.6);
          const gap = report.days.length > 1 ? (w - 44 - 16 - report.days.length * bar) / (report.days.length - 1) : 0;
          return (
            <svg width={w} height={CHART_HEIGHT} role="img" aria-label="每天各池命中占比" style={{ display: 'block' }}>
              {[0, 50, 100].map((p) => {
                const y = 6 + plot - (plot * p) / 100;
                return (
                  <>
                    <line x1={36} x2={w} y1={y} y2={y} stroke={colors.separatorSoft} />
                    <text x={30} y={y + 4} text-anchor="end" fill={colors.textTertiary} font-size="12" font-family={type.fontMono}>{p}%</text>
                  </>
                );
              })}
              {report.days.map((day, i) => {
                const x = 44 + i * (bar + gap);
                const hits = report.pools.map((pool) => day.hits[pool] ?? 0);
                const total = hits.reduce((sum, n) => sum + n, 0);
                let y = 6 + plot;
                return (
                  <g>
                    <title>{`${day.day} · ${report.pools.map((pool, k) => `${pool} ${hits[k]}`).join(' · ')}`}</title>
                    {hits.map((n, k) => {
                      const h = total ? (plot * n) / total : 0;
                      y -= h;
                      return h > 0 ? <rect x={x} y={y} width={bar} height={Math.max(h - 1, 0)} rx={2} fill={series(k)} /> : null;
                    })}
                    <text x={x + bar / 2} y={CHART_HEIGHT - 22} text-anchor="middle" fill={colors.textSecondary} font-size="12" font-family={type.fontMono}>{shortDay(day.day)}</text>
                    <text x={x + bar / 2} y={CHART_HEIGHT - 6} text-anchor="middle" fill={colors.textTertiary} font-size="12" font-family={type.fontMono}>{day.total}</text>
                  </g>
                );
              })}
            </svg>
          );
        }}
      </Show>
    </div>
  );
}

function PoolCard(props: { row: PoolRow; index: number; weeks: number }) {
  const lowRate = () => props.row.successRate != null && props.row.successRate < LOW_RATE;
  const manyTimeouts = () => props.row.timeouts > TIMEOUTS_PER_WEEK * props.weeks;
  return (
    <section {...sx(styles.card)}>
      <h2 {...sx(styles.cardHead)}>
        <span {...sx(styles.swatch, styles.swatchLarge)} style={{ background: series(props.index) }} />
        {props.row.pool}
        <Grow />
        <span {...sx(styles.label)}>占 {percent(props.row.share)}</span>
      </h2>
      <div {...sx(styles.big, lowRate() && styles.bad)}>{percent(props.row.successRate)}</div>
      <div {...sx(styles.label)}>成功率 · {props.row.hits} 次命中</div>
      <dl {...sx(styles.facts)}>
        <dt {...sx(styles.term)}>超时</dt>
        <dd {...sx(styles.value, manyTimeouts() && styles.bad)}>{props.row.timeouts}</dd>
        <dt {...sx(styles.term)}>未启动转出</dt>
        <dd {...sx(styles.value)}>{props.row.notStarted}</dd>
        <dt {...sx(styles.term)}>平均排队</dt>
        <dd {...sx(styles.value)}>{time(props.row.avgQueueMs)}</dd>
        <dt {...sx(styles.term)}>平均运行</dt>
        <dd {...sx(styles.value)}>{time(props.row.avgRunMs)}</dd>
        <dt {...sx(styles.term)}>p95 运行</dt>
        <dd {...sx(styles.value)}>{time(props.row.p95RunMs)}</dd>
        <dt {...sx(styles.term)}>运行分钟</dt>
        <dd {...sx(styles.value)}>{(props.row.minutes ?? 0).toLocaleString('en-US')}</dd>
        <dt {...sx(styles.term)}>省下</dt>
        <dd {...sx(styles.value)}>{props.row.savedUsd ? usd(props.row.savedUsd) : '—'}</dd>
      </dl>
    </section>
  );
}

/** Each repository that was built: attempts, runner minutes, and the list price those minutes saved. */
function Projects(props: { report: PoolReport }) {
  return (
    <div {...sx(styles.tableWrap)}>
      <table {...sx(styles.table)}>
        <thead>
          <tr>
            <th {...sx(styles.th, styles.start)}>项目</th>
            <th {...sx(styles.th)}>尝试</th>
            <th {...sx(styles.th)}>分钟</th>
            <th {...sx(styles.th)}>省下</th>
          </tr>
        </thead>
        <tbody>
          <For each={props.report.projects ?? []}>
            {(project) => (
              <tr>
                <td {...sx(styles.td, styles.start)}>{project.project}</td>
                <td {...sx(styles.td)}>{project.hits}</td>
                <td {...sx(styles.td)}>{project.minutes.toLocaleString('en-US')}</td>
                <td {...sx(styles.td)}>{project.savedUsd ? usd(project.savedUsd) : '—'}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

function Matrix(props: { report: PoolReport }) {
  return (
    <div {...sx(styles.tableWrap)}>
      <table {...sx(styles.table)}>
        <thead>
          <tr>
            <th {...sx(styles.th, styles.start)}>任务</th>
            <For each={props.report.pools}>
              {(pool, k) => (
                <th {...sx(styles.th)}>
                  <span {...sx(styles.poolHead)}>
                    <span {...sx(styles.swatch)} style={{ background: series(k()) }} />
                    {pool}
                  </span>
                </th>
              )}
            </For>
            <th {...sx(styles.th)}>成功率</th>
            <th {...sx(styles.th)}>超时</th>
            <th {...sx(styles.th)}>平均运行</th>
          </tr>
        </thead>
        <tbody>
          <For each={props.report.jobs}>
            {(job) => (
              <tr>
                <td {...sx(styles.td, styles.start)}>{job.job}</td>
                <For each={props.report.pools}>
                  {(pool, k) => {
                    const n = job.hits[pool] ?? 0;
                    return (
                      <td {...sx(styles.td, styles.cell, !n && styles.zero)}>
                        {n}
                        <Show when={n}>
                          <span {...sx(styles.bar)} style={{ width: `${Math.round((BAR_MAX * n) / job.total)}px`, background: series(k()) }} />
                        </Show>
                      </td>
                    );
                  }}
                </For>
                <td {...sx(styles.td, job.successRate != null && job.successRate < LOW_RATE && styles.bad)}>{percent(job.successRate)}</td>
                <td {...sx(styles.td)}>{job.timeouts}</td>
                <td {...sx(styles.td)}>{time(job.avgRunMs)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

/** The matrix as CSV: what the table shows, run time in seconds. */
function downloadCsv(report: PoolReport) {
  const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = [
    ['job', ...report.pools, 'success_rate', 'timeouts', 'avg_run_s'].join(','),
    ...report.jobs.map((job) =>
      [quote(job.job), ...report.pools.map((pool) => job.hits[pool] ?? 0), job.successRate == null ? '' : job.successRate.toFixed(4), job.timeouts, job.avgRunMs == null ? '' : Math.round(job.avgRunMs / 1000)].join(','),
    ),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`${lines.join('\n')}\n`], { type: 'text/csv' }));
  a.download = `pools-${report.range.key}-${report.range.days.at(-1)}.csv`;
  a.click();
}

export default function ReportApp() {
  const [range, setRange] = createSignal<RangeKey>('7d');
  const [report] = createResource(range, load);
  const weeks = () => (RANGES.find((r) => r.key === range())?.days ?? 7) / 7;
  document.title = '池子报告 · relay';

  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeMenu()) return;
    const target = event.target as HTMLElement;
    if (target.tagName === 'INPUT' || event.metaKey || event.ctrlKey) return;
    if (event.shiftKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      cycleAppearance();
    }
  });

  const top = (
    <>
      <Crumb parts={[{ label: 'relay' }, { label: '池子报告', here: true }]} />
      <Grow />
      <div role="radiogroup" aria-label="时间范围" {...sx(styles.segments)}>
        <For each={RANGES}>
          {(item) => (
            <button type="button" role="radio" aria-checked={range() === item.key} onClick={() => setRange(item.key)} {...sx(styles.segment, range() === item.key && styles.segmentOn)}>
              {item.label}
            </button>
          )}
        </For>
      </div>
      <Show when={report.latest}>
        {(current) => (
          <span {...sx(styles.dates)}>
            {shortDay(current().range.days[0])} — {shortDay(current().range.days.at(-1)!)}
          </span>
        )}
      </Show>
      <Button icon="download" disabled={!report.latest} onClick={() => downloadCsv(report.latest!)}>CSV</Button>
      <ThemeButton />
    </>
  );

  return (
    <AppShell top={top}>
      <main {...sx(styles.scroll)}>
        <div {...sx(styles.body)}>
          <Show when={report.latest} fallback={<div {...sx(styles.empty)}>{report.error ? `读取报告失败：${report.error.message}` : '正在读取…'}</div>}>
            {(current) => (
              <>
              <Show when={current().pending.length}>
                <div role="status" {...sx(styles.pending)}>
                  {current().pending.join('、')} 还没有日汇总，这次没有算进来；每天的清理任务会补上
                </div>
              </Show>
              <Show when={current().totals.attempts} fallback={<div {...sx(styles.empty)}>{current().pending.length ? '其余日子没有尝试记录' : '这段时间没有尝试记录'}</div>}>
                <div {...sx(styles.strip)}>
                  {[
                    [current().totals.attempts.toLocaleString('en-US'), '次尝试'],
                    [percent(current().totals.successRate), '成功率'],
                    [String(current().totals.timeouts), '超时'],
                    [String(current().totals.failovers), '故障转移'],
                    [time(current().totals.avgRunMs), '平均运行'],
                    [String(current().totals.undispatched), '未派发'],
                    [usd(current().totals.savedUsd ?? 0), '省下'],
                  ].map(([value, label]) => (
                    <div {...sx(styles.stat)}>
                      <span {...sx(styles.statValue)}>{value}</span>
                      <span {...sx(styles.label)}>{label}</span>
                    </div>
                  ))}
                </div>
                <section {...sx(styles.panel)}>
                  <h2 {...sx(styles.panelTitle)}>每天各池命中占比</h2>
                  <p {...sx(styles.panelSub)}>柱下是当天尝试次数</p>
                  <div {...sx(styles.legend)}>
                    <For each={current().poolRows}>
                      {(row, k) => (
                        <span {...sx(styles.legendItem)}>
                          <span {...sx(styles.swatch)} style={{ background: series(k()) }} />
                          {row.pool} {percent(row.share)}
                        </span>
                      )}
                    </For>
                  </div>
                  <Chart report={current()} />
                </section>
                <div {...sx(styles.cards)}>
                  <For each={current().poolRows}>{(row, k) => <PoolCard row={row} index={k()} weeks={weeks()} />}</For>
                </div>
                <section {...sx(styles.panel)}>
                  <h2 {...sx(styles.panelTitle)}>按项目</h2>
                  <p {...sx(styles.panelSub)}>每个仓库的尝试、runner 分钟与按列表价省下的钱</p>
                  <Projects report={current()} />
                </section>
                <section {...sx(styles.panel)}>
                  <h2 {...sx(styles.panelTitle)}>任务命中哪个池</h2>
                  <p {...sx(styles.panelSub)}>{RANGES.find((r) => r.key === range())?.label}内每个任务派发到各池的次数</p>
                  <Matrix report={current()} />
                </section>
              </Show>
              </>
            )}
          </Show>
        </div>
      </main>
    </AppShell>
  );
}
