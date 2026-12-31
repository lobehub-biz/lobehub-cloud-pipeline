# lobehub-cloud-pipeline

The build plane for [`lobehub-cloud`](https://github.com/lobehub-biz/lobehub-cloud): which stages a
pull request runs, in what order, and how their output reaches a reader.

Job definitions live here rather than in the application repository on purpose. A pull request under
test cannot edit the workflow that judges it, and a stage can be changed or added without touching
product source.

## How a run starts

1. A pull request into `main` on `lobehub-cloud` (opened, pushed, reopened, marked ready, or given
   the run label) fires our GitHub App. A push to `main` itself builds nothing: the PR already ran
   every stage, `test.yml` covers `main` on a schedule, and the base-relative gates have no base on
   a push.
2. The App's receiver (a Cloudflare Worker, [`worker/`](./worker)) verifies the webhook, opens one
   `in_progress` check per stage, and dispatches this repository with a commit SHA and a job id.
3. The dispatch carries an HMAC over `sha.job.timestamp`, valid for five minutes. The workflow
   refuses anything stale or unsigned.

The workflow file is read from this repository's default branch. Draft pull requests are not built;
marking one ready builds it, and so does every push after that.

### Pools

Where a job runs is chosen per dispatch, from the `POOLS` variable; `DEFAULT_POOLS` in
`worker/src/env.ts` is the single-hosted-pool fallback. Each pool is a repo that carries the
workflow plus the `runs-on` labels it accepts:

```toml
POOLS = '[{"id":"self","repo":"lobehub-biz/lobehub-cloud","weight":12,"runsOn":["self-hosted","lobehub-cloud-ci"],"billing":"own"},{"id":"public","repo":"lobehub-biz/lobehub-cloud-pipeline","weight":9,"runsOn":["ubuntu-latest"],"billing":"free"},{"id":"private","repo":"lobehub-biz/lobehub-cloud","weight":1,"runsOn":["ubuntu-latest"],"billing":"paid"}]'
```

`billing` says who pays for a minute there (`free` = a public repository's hosted minutes, `paid` =
a private repository's, `own` = self-hosted); a pool without it claims no saving.

`lobehub-cloud` carries its own `relay-build.yml`; the public orchestration repo stays as the free
pool. `repository_dispatch` only runs workflows on the default branch, so a pool repo without the
workflow on `main` accepts the dispatch and produces nothing — the probe then moves the job on.

Pools are ordered by descending weight, after excluding unhealthy or full pools. Weight is a
cost priority, not a traffic ratio: self-hosted capacity fills first, public hosted capacity next,
and private hosted capacity last. `max` is a hard limit (currently self 6, public 50, private 2),
including jobs waiting for a runner. No available slot means a bounded queue, not oversubscription.
The public and private hosted pools share the organization's standard hosted concurrency quota.
With GitHub Team's default 60-job limit, these caps leave at least eight slots for other hosted
workflows when both relay pools are full; this is headroom, not a reservation enforced by GitHub.
Infrastructure failures open a five-minute circuit (longer for repeated failures); a failed test
and cancellation do not count as broken infrastructure. Capacity, ownership and health live in
one transactional Durable Object. Leases last one hour, longer than the 45-minute workflow limit.

### Projects

A project is one repository. KV `projects` holds the list (edited with `wrangler kv key put`); when
the key is missing or unreadable only `PRIVATE_REPO` is served, as before:

```json
[{ "repo": "lobehub-biz/lobehub-cloud" },
 { "repo": "lobehub-biz/lobot", "dailyCap": 200, "pools": ["public"],
   "jobs": [{ "id": "build", "script": "lobot-build", "name": "Build app bundle", "repo": "lobehub-biz/lobot" }] }]
```

`wrangler kv key put --binding=KV --remote projects '<the JSON above>'` writes the list. Lobot's one
job is `.ci/jobs/lobot-build.sh` (`pnpm run build:main`; the workflow's Install step already ran
`pnpm install`), its `name` is pinned to lobot's required check `Build app bundle`, and its `pools`
is `["public"]` so it only spends free hosted minutes.

`repo` is the routing key (`pull_request` webhooks are matched on `repository.full_name`). The
project id is the repository name. Optional: `branch` (default `main`), `label` (default `ci:build`),
`dailyCap` (default `DAILY_CAP`), `pools` (pool ids it may run on; absent = all), `jobs` (absent =
the `jobs` list). Every key, URL and signature names its project: KV keys are `<project>:<name>:…`,
board slots `<project>:<sha>:<job>`, board PR state `pr:<project>:<pr>`, log keys
`logs/<project>/<job>/<sha>-…`, run URLs `/r/<project>/<sha>`, and a run link is signed over
`run/<project>/<sha>`. `scopes/` and `builds/` stay sha-keyed because the dispatch workflow and
`.ci` scripts both address them by sha; changing that contract is its own coordinated deploy.
Links written before this (`/r/<sha>`, `run/<sha>`) still open for the one project. State keyed
by the old KV names is not read any more: a PR in flight across the deploy needs a rerun.

Every attempt retains its pool, PR, SHA, job, check id, runner, run URL and timestamps in KV and
`attempts/YYYY-MM-DD/*.json` in R2 for 30 days. A summary update no longer erases pool history.
An attempt the watchdog closes at its deadline records why in `deadline` (`no-runner`, `no-report`).

The pool report (`/pools`, Access only) reads these records over 24 hours, 7 or 30 days: hits and
share per pool per UTC day, each pool's success rate, timeouts, unclaimed attempts moved on, queue
and run times, runner minutes per pool, and which pool each job landed on. Attempts are also grouped
by the repository they build — the project — with minutes and saved USD per project; a record written
before `repo` was kept is labelled 未知, never guessed into a repository. A rollup carries the summary
version it was written under (`v`), so one written before a field existed is rolled again by the
prune instead of read as final. Minutes count each attempt
that reached a runner, plus the 33 seconds of runner setup and teardown its own timestamps miss
(`RUNNER_OVERHEAD_MS`), rounded up to the whole minute the way GitHub bills a job — a pool is a
repository, so its minutes are what GitHub counts against that repository; a self-hosted pool's
minutes cost nothing. Minutes on a `free` pool also carry a `savedUsd` at GitHub's list price
(`HOSTED_USD_PER_MINUTE`), derived on read and never stored, so the day free public minutes stop
being free is one edit. It is an estimate of the list price, not of the bill avoided: the plan's
included usage is not deducted,
and a private repository's `ubuntu-latest` has 2 cores against a public one's 4, so the same job
would take longer there. Workflows outside the relay (`cancel-closed-pr`, `check`) are not counted.
To check it: `gh api /organizations/lobehub-biz/settings/billing/usage?year=Y&month=M&day=D`.
Each record carries its report fields as R2 metadata, so a day reads in one
listing; the daily prune writes a finished day to `rollups/attempts/YYYY-MM-DD.json` (up to three a
run) and the report reads that afterwards.

`runsOn` travels as JSON text in the dispatch, so the workflow reads it with `fromJSON`. A pool repo
must therefore carry the same `build.yml`; drift between pool repos is drift in what a check means.

### Retrying

The run page (`/r/<project>/<sha>`) leads with what failed: one card per failed job with the reason and the
lines around the first error, beside a rail listing every job with its state and duration. Its split
button reruns the failed jobs; its menu reruns the current job or everything, and cancels unfinished
jobs (`POST /rerun/<project>/<sha>?mode=failed|job|all`, `POST /cancel/<project>/<sha>?job=<id>|all`). Each failure card
and the log view (`/r/<project>/<sha>#job=<id>&L=<n>`, Esc back, `j`/`k` between jobs, `e` between errors)
can copy the failure for an agent: the excerpt and the failed step's last 200 lines, because `/log/*`
sits behind Access too. The page follows the system light or dark theme; `⇧D` switches it.

Two ways in, for every read and action: the link signature, or the Cloudflare Access session in front
of the worker. Links the relay hands out are signed for a week; a signed-in teammate needs none, so a
browser never meets an expired link.

A dispatch is probed every minute. Runner and service-container initialization get a five-minute
grace period from dispatch before unclaimed work moves to an untried healthy pool. Waiting for
pool capacity does not consume this initialization window.
Each attempt gets a new key. The executor claims that key in its first step, before checkout;
the board atomically decides between a claim and migration. A superseded or duplicate execution
is rejected before it can run PR code. This works across repositories: GitHub concurrency alone
is repository-scoped. A started attempt is never redispatched; its 47-minute deadline closes the
check on failure to report. If every pool is full, capacity is retried for at most 15 minutes.

The executor archives its output and reports to the relay. The relay App updates the **exact check
id it created**, and writes `done` only after GitHub acknowledges. A reporting outage remains
retryable. Terminal results are atomically settled in the board so late success cannot overwrite
cancellation. Probes and deadlines for older keys cannot affect newer attempts.

A claimed execution that fails checkout or runtime setup still reports its failure or cancellation
through the shell fallback in the Report step. That path needs neither Bun nor the trusted
checkout and uses the same signed owner-bound completion endpoint as the normal reporter.

A push to a pull request supersedes the commit before it: the workflow's `concurrency` group keeps
one run per stage and PR, and the relay closes the previous commit's checks as `cancelled` in the
same breath. A cancelled check is a normal outcome, not a failure, and the watchdog ignores it. Only
the newest commit of a PR has to be green.

## For agents

Everything is behind Cloudflare Access, so a `curl` without a token gets a login page. Every check's
summary therefore carries a plain-text URL, and the CI carries a service token on every write:

- `GET /log/<project>/<sha>` — JSON: each job with its state and its own signed text URL
- `GET /log/<project>/<sha>/<job>` — that log as `text/plain`, `?tail=200` for the end only

Both take the run signature already in the summary. A running signature lasts an hour; a finished
check carries seven days. `POST /rerun/<project>/<sha>?mode=failed` accepts the same signature.

Read them the way the workflow does:

```bash
curl -H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" \
     -H "CF-Access-Client-Secret: $CF_ACCESS_CLIENT_SECRET" \
     "<summary url>?tail=200"
```

Locally, `ci-log <sha>` lists a run and `ci-log <sha> <job> [n]` prints the tail; it reads the
signature out of the check summary and the token from `~/.config/lobehub/ci-access.env`.


## Jobs

| Job | Script | What it does |
| --- | --- | --- |
| `web-build` | `web-build.sh` | installs, builds the SPA, uploads `dist` to R2 |
| `test-packages` | `test-packages.sh` | workspace package tests against a Postgres service |
| `test-app-1`, `test-app-2` | `test-app-shard.sh` | application test suite, split in two shards |
| `pr-gates` | `pr-gates.sh` | every cheap check, one after another: publishes which paths the change touches (`pr-scope.sh`), refuses a submodule pointer that is not on canary (`check-submodule.sh`), file size, package boundaries, generated files |

A check that takes seconds belongs in `pr-gates.sh` as one more `gate`, not in a job of its own: a
job spends about two minutes on setup before its script starts. The run page lists the gates one by
one and names the ones that failed.

`pr-scope.sh` and `check-submodule.sh` are parts of `pr-gates`, not jobs: the job list in KV does not
name them.

Stages are independent GitHub runs. A job that needs another job's decision reads it from
`/scope/<sha>`: `pr-gates` publishes, the others wait with `wait-scope.sh` and fall back to the full
suite rather than to silence.

## Relay

[`worker/`](./worker) is the Cloudflare Worker behind the App: webhook intake, HMAC minting, the
watchdog queue, and the reader. It is the only part of this repository that runs at request time.

- `POST /webhook` — verified webhook intake, dispatches the jobs of one commit
- `POST /rerun/<project>/<sha>`, `POST /cancel/<project>/<sha>` — rerun failed, one or all jobs; cancel unfinished ones
- `/r/<project>/<sha>`, `/r/<project>/<sha>/state`, `/log/<project>/<sha>/<job>`, `/a/<key>` — run page, its JSON, one log as text, one archive
- `/v/<key>` — an old per-log link, redirected to its job on the run page
- `/pools`, `/pools/state?range=24h|7d|30d` — the pool report and its JSON, behind an Access session only
- `/_/*` — the page's built assets (`worker/ui`, Solid + StyleX; see [`DESIGN.md`](./DESIGN.md))
- `/ingest`, `/put`, `/done`, `/started`, `/scope` — the write side, used by the jobs themselves

The whole surface is walled by Cloudflare Access: pages want a person, writes want the `pipeline-ci`
service token. `/webhook` is the single bypass — GitHub App deliveries cannot carry headers — and its
own HMAC is what guards it. Every URL is signed with the same secret, so a link is useless without it.

```
bun run deploy            # from worker/: builds worker/ui, then wrangler deploy
wrangler tail             # watch it
bun run ui:dev            # the pages against sample data, http://localhost:5173
```

## Running a stage locally

The scripts assume the runner's environment. To run one by hand:

```bash
export APP_DIR=/path/to/lobehub-cloud   # the checkout the script works in
export CI_LOG=/tmp/stage.log            # where its output is captured
export CI_FAILED=/tmp/stage.failed      # exit codes, read by the reporter
.ci/exec.sh web-build .ci/jobs/web-build.sh
```

`exec.sh` wraps every command so output goes to the log file, the exit code is recorded, and one
`::error` line still reaches the run summary. `packages/protocol` holds the payload and job shapes
shared by the dispatcher and the workflow.

## Output

Build logs go to a private R2 bucket, gzipped, one object per job. The realtime ring is only a live
tail; once a run closes, the archive is the only copy, and a viewer opened afterwards backfills from
it. Both are gzipped through a redactor that strips SAS tokens, connection strings and GitHub
credentials before they leave the runner.

Each check is created `in_progress` before its dispatch, so the link works while the log is still
being written; the workflow closes it afterwards with a link that outlives the run.

## Retention

| Object | Rule |
| --- | --- |
| `logs/**` | 30 days; the link issued at the end of the run stays valid 7 |
| `builds/**` | 7 days |
| `attempts/**` | 30 days |
| `rollups/**` | 30 days |
| incomplete multipart uploads | aborted after 7 days |
| the realtime ring | dropped on `/done`, or by a 24-hour alarm if a run dies |

## Adding a job

One entry in the KV list under `jobs`, one script at `.ci/jobs/<id>.sh`. The worker knows no
particular job and no workflow edit is needed:

```bash
wrangler kv key put --binding=KV --remote jobs '[
  {"id":"web-build","repo":"lobehub-biz/lobehub-cloud"},
  {"id":"test-app-1","script":"test-app-shard","args":"1/2","name":"Test App (src/) (1/2)",
   "repo":"lobehub-biz/lobehub-cloud","timeout":900}
]'
```

- `id` is unique per dispatch and names the log key.
- `script` lets several jobs share one script (shards); `args` goes to it.
- `name` is the check name. Required-check rulesets match names, so a moved job keeps its old one.
- `timeout` is seconds before the watchdog first looks.
- `pools` lists the pool ids the job may run on, in the order to try them. Without it every pool is
  open, the heaviest `weight` first. `pr-gates` uses `["public","self","private"]`: the test jobs wait
  for the scope it publishes, so it must not queue behind them on our own machines. A later pool is
  used only when the ones before it are full, failing, or did not start the job within five minutes.

## Deploying the lifecycle protocol

1. Land the executor changes in **both** repositories (`build.yml` here and `relay-build.yml`
   in Cloud), together with `.ci/finish.ts`. Verify both default-branch workflows claim an attempt
   in `Verify dispatch`, passing the run URL including `run_attempt`, before any checkout.
2. Only then deploy the Worker. Do not deploy the new dispatcher against an old executor: the
   old executor cannot atomically claim a new-format attempt. Old current keys without an attempt
   record can still report signed results, and their watchdog deadlines still close unknown runs
   as failures. This compatibility does not replace updating both workflows first.
3. Reconcile checks completed during the deployment window. With the run page's existing signature
   (or an authenticated Access session), POST `/reconcile/<project>/<sha>?exp=...&sig=...` for a dry run.
   Add `apply=true` only after inspecting the proposed check ids and recorded results. Only the
   latest matching relay-owned legacy check with a recorded terminal result is changed; unknown
   results are never marked green. This is required because the old Worker only records `/done`
   and cannot close the check when the new reporter is deployed first.
4. Verify a real PR in each pool: one owner per attempt, the pinned named check closes, and a
   rejected/superseded execution cannot replace its result. Unit tests and packaging are separate
   evidence; do not describe an un-deployed branch as having repaired existing production checks.

## Closed PRs and dispatch scope

Cloud PR file lists are read before any runner is dispatched. Documentation, instructions and
non-test workflow configuration skip application builds, bundle gates and test shards/packages;
unchanged submodules skip their check too. Required checks receive explicit `skipped` conclusions.
Structural and scope checks remain. Unknown paths, failed/incomplete API reads, renamed runtime
sources and changes to the test workflow fail open. The manual `ci:build` label runs the full plan;
ordinary label changes do not trigger new builds.

A merged/closed PR sets a transactional barrier before queued starts or new execution claims.
Only its still-running checks/leases are cancelled. Both repositories carry `cancel-closed-pr.yml`:
a native closed event cancels that repository's PR workflows, and a signed `cancel-pr` dispatch
cancels relay runs in each pool repository using that repository's own Actions token. The App
retains its existing permissions. Push/scheduled/release jobs, other PRs and the cancellation
workflow itself are excluded. A second sweep catches delayed Actions run visibility.

Each cancel execution rechecks that the source PR remains in the same closed generation. A public
pool asks the authenticated relay to verify the private source PR. Reopened PRs get a distinct,
idempotent attempt generation, and an old close task cannot settle its new checks. Relay display
names include source repository, PR, SHA and job so queued runs can be identified before execution.
Historical anonymous relay runs cannot safely be inferred from time proximity.

Deploy the pipeline workflow/script changes first, then the paired Cloud workflow changes, then
the Worker. The cancellation workflows always check out trusted pipeline `main`, never PR code.
Pipeline documentation-only PRs also skip dependency installation and tests while retaining a
successful lightweight scope check.
