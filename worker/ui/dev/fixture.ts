import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { rangeOf, summarize, type AttemptRow } from '../../src/poolReport';
import type { RangeKey } from '../../src/reportTypes';
import type { JobState, RunState } from '../../src/runTypes';

/**
 * `vite dev` only: answers the worker's run endpoints with the sample run drawn on
 * artboard/pipeline-design-system (PR #4821), so pages can be built and compared against the
 * boards without a deployment. Never part of a build.
 */
const SHA = '9fedec7a3c1e5b2f0d4a6e8c1b3d5f7a9c0e2b4d';
const sig = 'exp=1798300000&sig=dev';

/** The test step starts on line 127, as on the p-log board. */
function shardLog(failed: boolean) {
  const out = ['===== install @ 2026-12-24T12:00:04+00:00 =====', 'bun install v1.4.3 (c6da4a4d3)', ''];
  const names = ['@lobehub/ui', 'zustand', 'vitest', 'drizzle-orm', 'next', 'react', 'antd', 'swr'];
  for (let i = 0; out.length < 123; i++) out.push(`+ ${names[i % 8]}@${1 + (i % 7)}.${i % 10}.${(i * 7) % 13}`);
  out.push('', '1412 packages installed [41.02s]', '===== install exit 0 =====');
  out.push('===== test-app-shard @ 2026-12-24T12:01:45+00:00 =====', 'related to this change: 37 file(s)', '', ' RUN  v3.2.4 /home/runner/work/lobehub-cloud-pipeline/app', '');
  out.push(...['src/store/chat/slices/message/action.test.ts (48 tests) 812ms', 'src/store/session/slices/session/action.test.ts (31 tests) 404ms', 'src/services/message/client.test.ts (22 tests) 196ms'].map((f) => ` ✓ ${f}`));
  if (failed) {
    out.push(
      ' ❯ src/services/session/client.test.ts (12 tests | 1 failed) 233ms',
      '   × SessionService > updateSessionConfig > should merge meta 18ms',
      "     → expected { title: 'a' } to deeply equal { title: 'b' }",
      ' ✓ src/features/AgentSetting/store/action.test.ts (17 tests) 151ms',
      ' ✓ src/database/repositories/session/index.test.ts (26 tests) 1204ms',
      '',
      '\u001b[31m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯\u001b[39m',
      '',
      '\u001b[31m FAIL \u001b[39m src/services/session/client.test.ts > SessionService > updateSessionConfig > should merge meta',
      "\u001b[31mAssertionError: expected { title: 'a' } to deeply equal { title: 'b' }\u001b[39m",
      '',
      '\u001b[32m- Expected\u001b[39m',
      '\u001b[31m+ Received\u001b[39m',
      '',
      '  {',
      '\u001b[32m-   "title": "b",\u001b[39m',
      '\u001b[31m+   "title": "a",\u001b[39m',
      '  }',
      '',
      '\u001b[36m ❯ src/services/session/client.test.ts:142:31\u001b[39m',
      '    140|     await service.updateSessionConfig(id, { meta: { title: \'b\' } });',
      '    141|     const result = await service.getSessionConfig(id);',
      "    142|     expect(result.meta).toEqual({ title: 'b' });",
      '       |                               ^',
      '    143|   });',
      '',
      ' Test Files  1 failed | 36 passed (37)',
      '      Tests  1 failed | 611 passed (612)',
      '===== test-app-shard exit 1 =====',
    );
  } else {
    out.push(' Test Files  37 passed (37)', '===== test-app-shard exit 0 =====');
  }
  return out.join('\n') + '\n';
}

const GATES_LOG = [
  '===== pr-gates @ 2026-12-24T12:00:21+00:00 =====',
  ...Array.from({ length: 204 }, (_, i) => `  checked ${['src/app', 'src/server', 'src/database', 'packages/types'][i % 4]}/${i}.ts`),
  '--- Size Gate', 'bundle within budget: 4.21 MB / 4.50 MB',
  '--- Changelog Gate', 'changelog entry found',
  '--- Locale Gate', 'locales in sync (18 languages)',
  '--- Model PG Tests',
  'src/database/models/agentCronJob.ts changed, but no getTestCloudDB() test covers it',
  '  expected one of: src/database/models/__tests__/agentCronJob.test.ts',
  '::error title=Model PG Tests::failed',
  '===== pr-gates exit 1 =====',
].join('\n') + '\n';

const DONE = (name: string, lines: number) => `===== ${name} @ 2026-12-24T12:00:30+00:00 =====\n${Array.from({ length: lines }, (_, i) => `ok ${i + 1}`).join('\n')}\n===== ${name} exit 0 =====\n`;

type Spec = [id: string, result: JobState['result'], pool: string | undefined, runner: string | undefined, startS: number, durS: number | null, log: string];
/** In the rail's order on board p-run; times are seconds after the run started, 278s ago. */
const SPECS: Spec[] = [
  ['test-app-shard 2/4', 'failure', 'self', 'mac-mini-03', 40, 192, shardLog(true)],
  ['pr-gates', 'failure', 'public', undefined, 20, 108, GATES_LOG],
  ['test-app-shard 4/4', 'running', 'public', undefined, 153, null, shardLog(false).split('\n').slice(0, 90).join('\n') + '\n'],
  ['web-build', 'queued', undefined, undefined, 0, null, ''],
  ['pr-scope', 'success', 'self', 'mac-mini-01', 2, 22, DONE('pr-scope', 30)],
  ['check-submodule', 'success', 'self', 'mac-mini-02', 2, 9, DONE('check-submodule', 12)],
  ['size-gate', 'success', 'self', 'mac-mini-01', 30, 31, DONE('size-gate', 40)],
  ['test-app-shard 1/4', 'success', 'self', 'mac-mini-02', 40, 174, shardLog(false)],
  ['test-app-shard 3/4', 'success', 'public', undefined, 40, 181, shardLog(false)],
  ['test-packages', 'skipped', 'self', 'mac-mini-01', 30, 4, DONE('test-packages', 3)],
];

/** Job ids are slugs; the name is what the page shows. */
function slug(name: string) {
  return name.replace(/[ /]+/g, '-');
}

function state(now: number): RunState {
  const T0 = now - 278_000;
  const jobs = SPECS.map(([name, result, pool, runner, startS, durS]): JobState => {
    const id = slug(name);
    const key = `logs/${id}/${SHA}-dev`;
    const createdAt = T0 + startS * 1000 - 2000;
    const queued = result === 'queued';
    const finished = !['running', 'queued'].includes(result);
    return {
      id, name, result, key, pool, runner,
      attempt: id === 'test-app-shard-2-4' ? 2 : 1,
      attempts: id === 'test-app-shard-2-4'
        ? [{ key: `${key}-1`, result: 'failure', createdAt: createdAt - 300_000, archiveUrl: `/a/${key}-1?${sig}` }, { key, result, createdAt, archiveUrl: `/a/${key}?${sig}` }]
        : [{ key, result, createdAt }],
      createdAt: queued ? now - 80_000 : createdAt,
      dispatchedAt: queued ? undefined : createdAt + 1000,
      startedAt: queued ? undefined : T0 + startS * 1000,
      finishedAt: durS == null ? undefined : T0 + (startS + durS) * 1000,
      started: !queued,
      phase: result === 'running' ? 'running' : queued ? 'capacity' : undefined,
      capacityEndsAt: queued ? now - 80_000 + 15 * 60_000 : undefined,
      runUrl: queued ? undefined : 'https://github.com/lobehub-biz/lobehub-cloud-pipeline/actions/runs/1',
      logUrl: `/log/${SHA}/${id}?${sig}`,
      archiveUrl: finished ? `/a/${key}?${sig}` : undefined,
    };
  });
  return {
    run: { sha: SHA, pr: 4821, title: 'fix(session): merge meta on config update', headRef: 'innei/session-meta', author: 'innei', startedAt: now - 278_000 },
    jobs,
    pools: [{ id: 'self', busy: 6, max: 6 }, { id: 'public', busy: 21, max: 50 }, { id: 'private', busy: 2, max: 2 }],
  };
}

/** Board c-pool-rate's 7-day matrix (self, public, private hits per job) spread over the last 30 days. */
const MATRIX: [job: string, self: number, pub: number, priv: number, runS: number][] = [
  ['pr-scope', 112, 3, 0, 22], ['check-submodule', 110, 5, 0, 9], ['size-gate', 104, 11, 0, 31], ['pr-gates', 72, 41, 2, 112],
  ['test-app-shard-1-4', 58, 55, 3, 178], ['test-app-shard-2-4', 56, 57, 4, 190], ['test-app-shard-3-4', 52, 60, 3, 184],
  ['test-app-shard-4-4', 50, 62, 4, 187], ['test-packages', 47, 66, 2, 252], ['web-build', 30, 76, 3, 401],
];

function attempts(now: number): AttemptRow[] {
  const rows: AttemptRow[] = [];
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  let n = 0;
  for (const [job, ...rest] of MATRIX) {
    const runS = rest[3];
    ['self', 'public', 'private'].forEach((pool, p) => {
      for (let i = 0; i < rest[p] * 4; i++, n++) {
        const createdAt = Math.min(now - 60_000, today - (n % 30) * 86_400_000 + ((n * 37) % 1200) * 60_000);
        const dispatchedAt = createdAt + (pool === 'self' ? 4000 : pool === 'public' ? 38_000 : 41_000);
        if (pool === 'public' && n % 13 === 0) {
          rows.push({ job, pool, result: 'not-started', createdAt, dispatchedAt, finishedAt: dispatchedAt + 300_000 });
          continue;
        }
        const startedAt = dispatchedAt + 5000;
        const failed = n % (pool === 'public' ? 9 : 17) === 0 || (job === 'pr-gates' && n % 6 === 0);
        rows.push({ job, pool, result: failed ? 'failure' : 'success', createdAt, dispatchedAt, startedAt, finishedAt: startedAt + runS * (800 + (n % 400)), deadline: failed && n % 4 === 0 ? 'no-report' : undefined });
      }
    });
  }
  for (let i = 0; i < 12; i++) rows.push({ job: 'web-build', result: 'failure', createdAt: today - i * 2 * 86_400_000 + 3_600_000 });
  return rows;
}

export function devFixture(): Plugin {
  return {
    name: 'relay-dev-fixture',
    apply: 'serve',
    transformIndexHtml(html, ctx) {
      const page = ctx.originalUrl?.startsWith('/pools') ? 'pools' : 'run';
      const boot = JSON.stringify({ page, sha: SHA, repo: 'lobehub-biz/lobehub-cloud', query: `?${sig}` });
      return html.replace('</head>', `<script id="boot" type="application/json">${boot}</script>\n</head>`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://dev');
        const send = (body: string | Uint8Array, type: string, headers: Record<string, string> = {}) => {
          res.writeHead(200, { 'content-type': type, ...headers });
          res.end(body);
        };
        if (url.pathname === `/r/${SHA}/state`) return send(JSON.stringify(state(Date.now())), 'application/json');
        if (url.pathname === '/pools/state') {
          const key = (['24h', '7d', '30d'] as RangeKey[]).find((k) => k === url.searchParams.get('range')) ?? '7d';
          const now = Date.now();
          return send(JSON.stringify(summarize(attempts(now), rangeOf(key, now), ['self', 'public', 'private'])), 'application/json');
        }
        const log = /^\/log\/[^/]+\/(.+)$/.exec(url.pathname);
        if (log) {
          const spec = SPECS.find(([name]) => slug(name) === log[1]);
          if (!spec) return next();
          const lines = spec[6].split('\n');
          const tail = Number(url.searchParams.get('tail'));
          const offset = tail ? Math.max(0, lines.length - 1 - tail) : 0;
          return send(lines.slice(offset).join('\n'), 'text/plain; charset=utf-8', { 'x-line-offset': String(offset) });
        }
        if (url.pathname.startsWith('/a/logs/')) {
          const spec = SPECS.find(([name]) => slug(name) === url.pathname.split('/')[3]);
          if (!spec) return next();
          return send(gzipSync(spec[6]), 'application/gzip');
        }
        if (/^\/(rerun|cancel)\//.test(url.pathname) && req.method === 'POST') {
          return send(JSON.stringify(url.pathname.startsWith('/rerun') ? { started: 2, cancelled: 0 } : { cancelled: 1 }), 'application/json');
        }
        next();
      });
    },
  };
}
