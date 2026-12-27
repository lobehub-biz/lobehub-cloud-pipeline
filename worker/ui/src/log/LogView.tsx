import * as stylex from '@stylexjs/stylex';
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import type { JobState } from '../../../src/runTypes';
import { parseLog, type ParsedLog } from '../../../src/ui/parse';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { openMenu, type MenuItem } from '../components/Menu';
import { StatusDot } from '../components/StatusDot';
import { toast } from '../components/Toast';
import { agentText } from '../lib/agentText';
import { clock, dur, jobDur, LABEL, placement, plain, unfinished } from '../lib/format';
import { BOOT } from '../run/boot';
import { copy, lineUrl, runUrl } from '../run/api';
import { go, replaceLine, route } from '../run/route';
import { jobs, now, refresh, state } from '../run/store';
import { sx } from '../sx';
import { colors, depth, radius, size, space, type } from '../tokens.stylex';
import { FindBar, type FindController } from './FindBar';
import { findHits, findPattern } from './find';
import { lineStyles } from './lines';
import { LogDoc } from './LogDoc';

/**
 * Layout sheet, log page: toolbar 44, step row 32, the log in 12/20 mono with a 12px error ruler
 * on the right, status bar 28. Board log-full keeps the job rail on the left; under 1024 the rail
 * folds into the top bar's "任务" menu. Find floats at the log's top right (c-find-float) and
 * pushes the error navigation 8px below it.
 */
const NARROW = '@media (max-width: 1023px)';
const PARSE_DELAY_MS = 800;
const GUTTER_PX = 60;
const [wrap, setWrap] = createSignal(true);

/** The key handler of the open log view, for RunApp's single keydown listener. */
export const [logKeys, setLogKeys] = createSignal<((event: KeyboardEvent) => void) | null>(null);

const styles = stylex.create({
  column: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  toolbar: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: space.s2,
    height: 44,
    paddingInline: `${space.s4} ${space.s3}`,
    minWidth: 0,
    backgroundColor: colors.bar,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separator,
  },
  name: { font: type.heading, whiteSpace: 'nowrap' },
  meta: {
    minWidth: 0,
    color: colors.textSecondary,
    font: type.meta,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    display: { default: 'block', [NARROW]: 'none' },
  },
  link: { color: colors.accent, textDecoration: { default: 'none', ':hover': 'underline' } },
  grow: { flex: 1, minWidth: 0 },
  banner: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    paddingBlock: 6,
    paddingInline: space.s4,
    backgroundColor: colors.warningFill,
    color: colors.warning,
  },
  step: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: space.s2,
    height: size.row,
    paddingInline: space.s4,
    backgroundColor: colors.fill,
    color: colors.textSecondary,
    font: type.meta,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: colors.separatorSoft,
  },
  stepName: { color: colors.text, fontWeight: 600 },
  stepRight: { marginInlineStart: 'auto', display: 'flex', gap: space.s3 },
  bad: { color: colors.negativeText },
  good: { color: colors.positive },
  body: { flex: 1, position: 'relative', minHeight: 0 },
  scroller: { position: 'absolute', inset: '0 12px 0 0', overflow: 'auto', paddingBlock: '4px 40px' },
  ruler: {
    position: 'absolute',
    top: 0,
    insetInlineEnd: 0,
    bottom: 0,
    width: 12,
    backgroundColor: colors.bar,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: colors.separatorSoft,
  },
  tick: {
    position: 'absolute',
    insetInlineEnd: 3,
    width: 6,
    height: 3,
    padding: 0,
    borderWidth: 0,
    borderRadius: 1,
    backgroundColor: colors.negative,
    cursor: 'pointer',
  },
  hitTick: { backgroundColor: colors.accent, cursor: 'default' },
  errnav: {
    position: 'absolute',
    insetInlineEnd: 26,
    top: 10,
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    padding: '3px 4px 3px 10px',
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.negativeLine,
    borderRadius: radius.control,
    boxShadow: depth.float,
    color: colors.negativeText,
    font: type.meta,
    fontVariantNumeric: 'tabular-nums',
  },
  errnavBelowFind: { top: 58 },
  latest: { position: 'absolute', insetInlineEnd: 26, bottom: 16, boxShadow: depth.float },
  status: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: space.s4,
    height: 28,
    paddingInline: space.s4,
    backgroundColor: colors.bar,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: colors.separator,
    color: colors.textTertiary,
    font: type.meta,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
  pos: { fontFamily: type.fontMono, fontVariantNumeric: 'tabular-nums' },
  keys: { display: { default: 'inline', [NARROW]: 'none' } },
  empty: { paddingBlock: 60, color: colors.textTertiary, textAlign: 'center', whiteSpace: 'normal', font: type.body },
  wait: { display: 'flex', justifyContent: 'center', paddingTop: 40, whiteSpace: 'normal', font: type.body },
  card: {
    width: 640,
    maxWidth: 'calc(100% - 32px)',
    padding: `14px ${space.s4}`,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colors.separator,
    borderRadius: radius.card,
  },
  cardTitle: { margin: '0 0 10px', font: type.heading },
  stage: {
    display: 'grid',
    gridTemplateColumns: '18px minmax(0, 1fr) auto',
    columnGap: 10,
    rowGap: 2,
    alignItems: 'start',
    paddingBlock: 5,
    color: colors.textTertiary,
  },
  stageNow: { color: colors.text },
  stageDone: { color: colors.textSecondary },
  stageDot: { display: 'flex', justifyContent: 'center', paddingTop: 6 },
  stageTime: { color: colors.textTertiary, font: type.meta, fontFamily: type.fontMono },
  stageSub: { gridColumn: '2 / 4', color: colors.textTertiary, font: type.meta },
  waitNote: { marginTop: 10, color: colors.textTertiary, font: type.meta },
});

type Stage = { state: 'done' | 'now' | 'next'; label: string; time: string; sub?: string };

/** Board-less but carried over: what a queued job is waiting for, stage by stage. */
function WaitingPanel(props: { job: JobState }) {
  const stages = (): Stage[] => {
    const job = props.job;
    const t = now();
    const pools = (state()?.pools ?? []).map((p) => `${p.id} ${p.busy}/${p.max ?? '∞'}`).join(' · ');
    const capacity = job.phase === 'capacity';
    const claim = job.phase === 'claim';
    return [
      { state: 'done', label: 'check 已创建', time: clock(job.createdAt) },
      {
        state: capacity ? 'now' : claim ? 'done' : 'next',
        label: capacity ? `等待池容量 · 已等 ${dur(t - (job.createdAt ?? t))}` : '等待池容量',
        time: '最多 15m',
        sub: capacity ? `${pools}；每 60 秒探测一次` : undefined,
      },
      {
        state: claim ? 'now' : 'next',
        label: claim ? `已派发到 ${job.pool}，等 runner 认领 · ${dur(t - (job.dispatchedAt ?? t))}` : '派发到池，等 runner 认领',
        time: '5m 宽限',
        sub: `${claim && job.graceEndsAt ? `还剩 ${dur(job.graceEndsAt - t)}；` : ''}宽限期内没有 runner 认领，就换到另一个健康的池`,
      },
      { state: 'next', label: '开始输出日志', time: '—' },
    ];
  };
  return (
    <div {...sx(styles.wait)}>
      <div {...sx(styles.card)}>
        <h2 {...sx(styles.cardTitle)}>{props.job.result === 'pending' ? '还没有派发' : '还没有输出：在等 runner'}</h2>
        <For each={stages()}>
          {(stage) => (
            <div {...sx(styles.stage, stage.state === 'now' && styles.stageNow, stage.state === 'done' && styles.stageDone)}>
              <span {...sx(styles.stageDot)}>
                <StatusDot state={stage.state === 'done' ? 'success' : stage.state === 'now' ? 'running' : 'queued'} />
              </span>
              <span>{stage.label}</span>
              <span {...sx(styles.stageTime)}>{stage.time}</span>
              <Show when={stage.sub}>
                <span {...sx(styles.stageSub)}>{stage.sub}</span>
              </Show>
            </div>
          )}
        </For>
        <div {...sx(styles.waitNote)}>第一行输出到达时，页面会自动切换到日志</div>
      </div>
    </div>
  );
}

export function LogView(props: { jobId: string }) {
  const job = createMemo(() => state()?.jobs.find((j) => j.id === props.jobId));
  let scroller!: HTMLDivElement;
  let box!: HTMLDivElement;
  let doc!: LogDoc;

  const [parsed, setParsed] = createSignal<ParsedLog | null>(null);
  const [err, setErr] = createSignal(-1);
  const [live, setLive] = createSignal(false);
  const [waiting, setWaiting] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [banner, setBanner] = createSignal<{ kind: 'ring'; kb: number } | { kind: 'attempt'; n: number; result: string } | null>(null);
  const [pos, setPos] = createSignal('');
  const [step, setStep] = createSignal<ParsedLog['steps'][number] | null>(null);
  const [latest, setLatest] = createSignal(false);
  const [lineCount, setLineCount] = createSignal(0);

  let loadedKey: string | undefined;
  let attemptKey: string | null = null;
  let follow = true;
  let streamed = false;
  let offset = 0;
  let retry = 0;
  let sel = -1;
  let ws: WebSocket | null = null;
  let parseTimer = 0;
  let retryTimer = 0;
  let scrollFrame = 0;
  /** Set when the view goes away: work resumed after an await must not open or reopen a socket for it. */
  let disposed = false;

  function close() {
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
    setLive(false);
    clearTimeout(parseTimer);
    clearTimeout(retryTimer);
  }

  async function appendAll(text: string) {
    const lines = text.split('\n');
    const step = 4000;
    for (let i = 0; i < lines.length; i += step) {
      doc.append(lines.slice(i, i + step).join('\n') + (i + step < lines.length ? '\n' : ''));
      setLineCount(doc.lines.length);
      // Yield a frame between batches so a long log paints while it loads.
      const frame = Promise.withResolvers<number>();
      requestAnimationFrame(frame.resolve);
      await frame.promise;
      if (disposed) return;
    }
  }

  function parse() {
    const result = parseLog(doc.text(), { failed: job()?.result === 'failure' });
    doc.mark(result);
    setParsed(result);
    setLineCount(doc.lines.length);
    onScroll();
  }

  function reset() {
    close();
    doc.reset();
    setParsed(null);
    setErr(-1);
    setLoadError(null);
    setBanner(null);
    find.close();
    sel = -1;
    offset = 0;
    setLineCount(0);
  }

  async function load(j: JobState, line: number) {
    reset();
    loadedKey = j.key;
    attemptKey = null;
    follow = !line;
    streamed = false;
    retry = 0;
    if (j.result === 'queued' || j.result === 'pending') {
      setWaiting(true);
      if (j.watchUrl) stream(j, true);
      return;
    }
    setWaiting(false);
    try {
      const res = await fetch(j.logUrl);
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${text}`);
      if (disposed || loadedKey !== j.key) return;
      // A running log comes from the room's ring, which keeps only the last 512 KB.
      if (unfinished(j)) offset = Number(res.headers.get('x-ring-start') ?? 0);
      if (offset) setBanner({ kind: 'ring', kb: Math.round(offset / 1024) });
      await appendAll(text);
      if (disposed || loadedKey !== j.key) return;
      parse();
      if (line) gotoLine(line - 1, true);
      else toLatest();
      if (unfinished(j) && j.watchUrl) return stream(j, false);
    } catch (error) {
      setLoadError(`读取日志失败：${error instanceof Error ? error.message : error}`);
    }
  }

  function stream(j: JobState, waitingNow: boolean) {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${j.watchUrl}&from=${offset + (waitingNow ? 0 : doc.text().length)}`);
    ws = socket;
    setLive(true);
    streamed = true;
    socket.onopen = () => {
      retry = 0;
    };
    socket.onmessage = (event) => {
      setWaiting(false);
      doc.append(String(event.data));
      setLineCount(doc.lines.length);
      if (follow) scroller.scrollTop = scroller.scrollHeight;
      clearTimeout(parseTimer);
      parseTimer = window.setTimeout(parse, PARSE_DELAY_MS);
    };
    // A close is the job finishing (the effect below loads the archive) or the network: reconnect with backoff.
    socket.onclose = () => {
      ws = null;
      setLive(false);
      refresh().then(() => {
        const current = job();
        if (disposed || !current || attemptKey || current.key !== loadedKey || !unfinished(current) || waiting()) return;
        retryTimer = window.setTimeout(() => {
          if (!disposed && !ws && loadedKey === current.key) stream(current, false);
        }, Math.min(30_000, 1000 * 2 ** retry++));
      });
    };
  }

  async function loadAttempt(attempt: JobState['attempts'][number], n: number) {
    reset();
    setWaiting(false);
    try {
      const res = await fetch(attempt.archiveUrl!);
      if (!res.ok || !res.body) throw new Error(String(res.status));
      await appendAll(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
      if (disposed) return;
      attemptKey = attempt.key;
      parse();
      toLatest();
      setBanner({ kind: 'attempt', n, result: LABEL[attempt.result as keyof typeof LABEL] ?? attempt.result ?? '未知' });
    } catch (error) {
      toast(`操作失败：读取这次尝试的日志失败（${error instanceof Error ? error.message : error}）`, {});
      load(job()!, 0);
    }
  }

  /** Opening a log always starts at its latest line and keeps following live output. */
  function toLatest() {
    follow = true;
    scroller.scrollTop = scroller.scrollHeight;
  }

  function gotoLine(i: number, select: boolean) {
    const el = doc.els[Math.max(0, Math.min(i, doc.els.length - 1))];
    if (!el) return;
    follow = false;
    el.scrollIntoView({ block: 'center' });
    if (select) selectLine(Number(el.dataset.i));
  }

  function selectLine(i: number) {
    sel = i;
    doc.select(i);
    replaceLine(props.jobId, i + 1);
  }

  function nextError(dir: number) {
    const errors = parsed()?.errors ?? [];
    if (!errors.length) return;
    const n = errors.length;
    const next = err() === -1 ? (dir > 0 ? 0 : n - 1) : (err() + dir + n) % n;
    setErr(next);
    doc.current(errors[next].line);
    gotoLine(errors[next].line, false);
  }

  function nextStep(dir: number) {
    const result = parsed();
    if (!result) return;
    const first = doc.firstVisible(scroller.scrollTop);
    const starts = result.steps.map((s) => s.start).sort((a, b) => a - b);
    const target = dir > 0 ? starts.find((s) => s > first + 1) : starts.filter((s) => s < first).pop();
    if (target == null) return;
    follow = false;
    doc.els[target]?.scrollIntoView({ block: 'start' });
  }

  function onScroll() {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
      if (atBottom) follow = true;
      else if (live()) follow = false;
      setLatest(live() && !atBottom);
      const total = doc.lines.length;
      const first = total ? doc.firstVisible(scroller.scrollTop) : 0;
      const last = Math.min(total, first + Math.ceil(scroller.clientHeight / doc.lineHeight));
      setPos(total ? `L${first + 1}–L${last} / ${total}` : '');
      const steps = (parsed()?.steps ?? []).filter((s) => s.parent === undefined && s.start <= first);
      setStep(steps[steps.length - 1] ?? null);
    });
  }

  function onGutter(event: MouseEvent) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!row || event.clientX - row.getBoundingClientRect().left > GUTTER_PX) return;
    const i = Number(row.dataset.i);
    selectLine(i);
    copy(lineUrl(props.jobId, i + 1), `已复制 L${i + 1} 的链接`);
  }

  // Find: input runs it at once, or 150ms after the last key past 50 000 lines.
  const [findOpen, setFindOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [caseSensitive, setCaseSensitive] = createSignal(false);
  const [regex, setRegex] = createSignal(false);
  const [hits, setHits] = createSignal<number[]>([]);
  const [hit, setHit] = createSignal(-1);
  const [invalid, setInvalid] = createSignal(false);
  let marked: number[] = [];
  let findTimer = 0;

  function runFind(stepBy: number) {
    for (const i of marked) doc.highlight(i, null);
    marked = [];
    const re = findPattern(query(), { caseSensitive: caseSensitive(), regex: regex() });
    setInvalid(re === 'invalid');
    if (re === 'invalid' || !re) {
      setHits([]);
      setHit(-1);
      return;
    }
    let list = hits();
    let at = hit();
    if (stepBy === 0) {
      list = findHits(doc.lines, re);
      const first = doc.firstVisible(scroller.scrollTop);
      at = list.length ? Math.max(0, list.findIndex((i) => i >= first)) : -1;
    } else if (list.length) {
      at = (at + stepBy + list.length) % list.length;
    }
    setHits(list);
    setHit(at);
    for (const i of list.slice(Math.max(0, at - 200), at + 200)) {
      doc.highlight(i, re, i === list[at]);
      marked.push(i);
    }
    if (at >= 0) gotoLine(list[at], false);
  }

  const find: FindController = {
    open: findOpen,
    query,
    caseSensitive,
    regex,
    hits,
    hit,
    invalid,
    show: () => setFindOpen(true),
    close: () => {
      for (const i of marked) doc?.highlight(i, null);
      marked = [];
      setHits([]);
      setHit(-1);
      setFindOpen(false);
    },
    input: (value) => {
      setQuery(value);
      clearTimeout(findTimer);
      if (doc.lines.length > 50_000) findTimer = window.setTimeout(() => runFind(0), 150);
      else runFind(0);
    },
    toggleCase: () => {
      setCaseSensitive(!caseSensitive());
      runFind(0);
    },
    toggleRegex: () => {
      setRegex(!regex());
      runFind(0);
    },
    step: runFind,
  };

  function moreMenu(anchor: HTMLElement) {
    const j = job();
    if (!j) return;
    const past = j.attempts.filter((a) => a.archiveUrl && a.key !== j.key);
    const actions: MenuItem[] = [
      { icon: 'link', label: '复制运行链接', hint: '7 天', run: () => copy(runUrl(), '已复制运行链接') },
      { icon: 'copy', label: '复制全部文本', run: () => copy(plain(doc.text()), '已复制全部日志') },
      {
        icon: 'download',
        label: '下载 .log',
        run: () => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([plain(doc.text())], { type: 'text/plain' }));
          a.download = `${j.id}-${BOOT.sha.slice(0, 8)}.log`;
          a.click();
        },
      },
      ...(j.archiveUrl ? [{ icon: 'download' as const, label: '下载 .log.gz', href: j.archiveUrl }] : []),
      { icon: 'ext', label: '打开原文', href: j.logUrl },
    ];
    openMenu(anchor, [
      { items: actions },
      {
        cap: '更早的尝试',
        scroll: true,
        items: past.map((a) => {
          const n = j.attempts.indexOf(a) + 1 + Math.max(0, j.attempt - j.attempts.length);
          return { icon: 'history', label: `第 ${n} 次尝试`, hint: LABEL[a.result as keyof typeof LABEL] ?? a.result ?? '', run: () => loadAttempt(a, n) };
        }),
      },
    ]);
  }

  function copyForAgent() {
    const j = job();
    const run = state()?.run;
    if (!j || !run) return;
    copy(agentText({ repo: BOOT.repo, origin: location.origin }, j, run, doc.lines, parsed() ?? parseLog(''), 0), '已复制给 Agent 的失败摘要');
  }

  function onKey(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      find.show();
      return;
    }
    const target = event.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || event.metaKey || event.ctrlKey || event.altKey) return;
    const list = jobs();
    const at = list.findIndex((j) => j.id === props.jobId);
    const key = event.key;
    if (key === 'Escape') {
      event.preventDefault();
      if (findOpen()) find.close();
      else go(null);
    } else if (key === 'j' || key === 'k') {
      const next = list[(at + (key === 'j' ? 1 : -1) + list.length) % list.length];
      if (next) {
        event.preventDefault();
        go(next.id);
      }
    } else if (key === 'e' || key === 'E') {
      event.preventDefault();
      nextError(event.shiftKey ? -1 : 1);
    } else if (key === ']' || key === '[') {
      event.preventDefault();
      nextStep(key === ']' ? 1 : -1);
    } else if (key === 'w') {
      event.preventDefault();
      setWrap(!wrap());
    } else if (key === 'l') {
      event.preventDefault();
      const i = sel >= 0 ? sel : doc.firstVisible(scroller.scrollTop);
      selectLine(i);
      copy(lineUrl(props.jobId, i + 1), `已复制 L${i + 1} 的链接`);
    }
  }

  onMount(() => {
    doc = new LogDoc(box);
    setLogKeys(() => onKey);
  });
  onCleanup(() => {
    disposed = true;
    close();
    setLogKeys(null);
  });

  // First load, then a rerun or a failover (new attempt key), or a live view whose job finished.
  createEffect(
    on(job, (j) => {
      if (!j || attemptKey) return;
      if (loadedKey === undefined || j.key !== loadedKey || (!unfinished(j) && streamed && !ws)) load(j, loadedKey === undefined ? route().line : 0);
    }),
  );
  // A link to another line of the same job.
  createEffect(
    on(
      () => route().line,
      (line) => {
        if (line && doc.els.length) gotoLine(line - 1, true);
      },
      { defer: true },
    ),
  );

  const exit = () => parsed()?.steps.find((s) => s.parent === undefined && s.exit)?.exit;
  const errorCount = () => parsed()?.errors.length ?? 0;

  return (
    <section {...sx(styles.column)}>
      <Show when={job()} fallback={<div {...sx(styles.empty)}>{state() ? `这个运行里没有任务 ${props.jobId}` : '正在读取…'}</div>}>
        {(j) => (
          <div {...sx(styles.toolbar)}>
            <StatusDot state={j().result} />
            <span {...sx(styles.name)}>{j().name}</span>
            <Show
              when={j().result === 'failure'}
              fallback={<Chip tone={j().result === 'success' ? 'ok' : unfinished(j()) ? 'warn' : 'neutral'}>{LABEL[j().result]}</Chip>}
            >
              <Chip tone="bad">{exit() != null ? `exit ${exit()}` : '失败'}</Chip>
            </Show>
            <span {...sx(styles.meta)}>
              {[j().attempt > 1 ? `第 ${j().attempt} 次尝试` : null, placement(j()), jobDur(j(), now())].filter(Boolean).join(' · ')}
              <Show when={j().runUrl}>
                {(href) => (
                  <>
                    {' · '}
                    <a href={href()} target="_blank" rel="noopener" {...sx(styles.link)}>Actions run ↗</a>
                  </>
                )}
              </Show>
            </span>
            <span {...sx(styles.grow)} />
            <Button icon="search" kbd="⌘F" onClick={() => find.show()}>查找</Button>
            <Show when={errorCount()}>
              <Button variant="danger" icon="err" kbd="E" onClick={() => nextError(1)}>
                错误 {err() + 1}/{errorCount()}
              </Button>
            </Show>
            <Button variant="toggle" on={wrap()} onClick={() => setWrap(!wrap())}>换行</Button>
            <Button icon="bot" disabled={!lineCount()} onClick={copyForAgent}>复制给 Agent</Button>
            <Button variant="ghost" icon="more" label="更多" popup onClick={(event) => moreMenu(event.currentTarget as HTMLElement)} />
          </div>
        )}
      </Show>
      <Show when={banner()} keyed>
        {(note) => (
          <div role="status" {...sx(styles.banner)}>
            {note.kind === 'ring' ? (
              <>日志开头的 {note.kb} KB 已不在实时缓冲里，下面的行号从缓冲开头算起；任务结束后会载入完整日志</>
            ) : (
              <>
                正在看第 {note.n} 次尝试（{note.result}）
                <Button small variant="text" onClick={() => load(job()!, 0)}>回到最新一次</Button>
              </>
            )}
          </div>
        )}
      </Show>
      <Show when={step()}>
        {(s) => {
          const bad = () => s().exit !== null && s().exit !== 0;
          return (
            <div {...sx(styles.step)}>
              <span {...sx(bad() ? styles.bad : styles.good)}>{s().exit === null ? '●' : bad() ? '✗' : '✓'}</span>
              <span {...sx(styles.stepName)}>{s().name}</span>
              <Show when={s().startedAt}>{(at) => <span>{clock(Date.parse(at()))} 开始</span>}</Show>
              <span {...sx(styles.stepRight)}>
                <Show when={s().exit !== null} fallback={<span>进行中</span>}>
                  <span {...sx(bad() ? styles.bad : styles.good)}>exit {s().exit}</span>
                </Show>
              </span>
            </div>
          );
        }}
      </Show>
      <div {...sx(styles.body)}>
        <div ref={scroller} onScroll={onScroll} {...sx(styles.scroller, lineStyles.log, wrap() && lineStyles.wrap)}>
          <Show when={waiting() && job()}>{(j) => <WaitingPanel job={j()} />}</Show>
          <Show when={loadError()}>{(message) => <div {...sx(styles.empty)}>{message()}</div>}</Show>
          <div ref={box} onClick={onGutter} />
        </div>
        <div aria-hidden="true" {...sx(styles.ruler)}>
          <For each={find.hits().slice(0, 1000)}>
            {(i) => <span {...sx(styles.tick, styles.hitTick)} style={{ top: `${(i / Math.max(1, lineCount())) * 100}%` }} />}
          </For>
          <For each={parsed()?.errors ?? []}>
            {(error, i) => (
              <button
                type="button"
                tabIndex={-1}
                title={`L${error.line + 1}`}
                onClick={() => {
                  setErr(i());
                  doc.current(error.line);
                  gotoLine(error.line, false);
                }}
                {...sx(styles.tick)}
                style={{ top: `${(error.line / Math.max(1, lineCount())) * 100}%` }}
              />
            )}
          </For>
        </div>
        <FindBar find={find} />
        <Show when={errorCount()}>
          <div {...sx(styles.errnav, findOpen() && styles.errnavBelowFind)}>
            错误 {err() + 1} / {errorCount()}
            <Button small variant="ghost" icon="up" label="上一个错误" onClick={() => nextError(-1)} />
            <Button small variant="ghost" icon="down" label="下一个错误" onClick={() => nextError(1)} />
          </div>
        </Show>
        <Show when={latest()}>
          <Button
            icon="arrowDown"
            xstyle={styles.latest}
            onClick={() => {
              follow = true;
              scroller.scrollTop = scroller.scrollHeight;
              setLatest(false);
            }}
          >
            最新
          </Button>
        </Show>
      </div>
      <div {...sx(styles.status)}>
        <span {...sx(styles.pos)}>{pos()}</span>
        <span {...sx(styles.grow)} />
        <span {...sx(styles.keys)}>Esc 回到概览 · j/k 任务 · e 错误 · [ ] 步骤 · l 复制行链接 · w 换行</span>
      </div>
    </section>
  );
}
