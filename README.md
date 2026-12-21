# lobehub-cloud-build

A build companion for the private [`lobehub-cloud`](https://github.com/lobehub-biz/lobehub-cloud)
repository.

No application source lives here. What lives here is the workflow and the scripts it runs; the
private repository is checked out into `app/` for the duration of a job and dropped afterwards.

## Triggering

A GitHub App on the private repository asks a relay (Cloudflare Worker) to dispatch `build` here.
The dispatch carries a commit SHA and a job id, plus an HMAC over `sha.job.timestamp` valid for five
minutes.

The workflow file is read from this repository's default branch, so the pull request under test
cannot change it.

Draft pull requests are not built. Marking one ready builds it, and so does every push after that.

## Jobs

| Job | What it does |
| --- | --- |
| `web-build` | installs, builds the web app, uploads the dist to R2 |
| `size-gate` | compares the build against the size baseline kept in the private repository |

`size-gate` is a required status check on the private repository.

## Output

Build logs go to a private R2 bucket, gzipped, one object per job. The check run points at a signed
viewer URL rather than at the run page.

The check is created as `in_progress` before the dispatch, so its link works while the log is still
being written; the workflow closes it afterwards, with a link valid for 7 days.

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

A job that needs another job's decision reads it from `/scope/<sha>`, since a GitHub job output does
not survive into a foreign run: `pr-scope` publishes, the others wait with `wait-scope.sh` and fall
back to the full suite rather than to silence.

## Viewer

The stage page is an xterm terminal on the WebGL renderer, sized by `FitAddon`. It stays on the last
line while the reader is at the bottom and stops when they scroll up; the `latest` pill returns.
`⌘F` / `Ctrl+F` searches, `Enter` and `⇧Enter` step through hits, `Esc` closes.

## Retention

| Object | Rule |
| --- | --- |
| `logs/**` | 30 days; the link issued at the end of the run stays valid 7 |
| `builds/**` | 7 days |
| incomplete multipart uploads | aborted after 7 days |
| the realtime ring | dropped on `/done`, or by a 24-hour alarm if a run dies |

The ring is only the live tail. After `/done` the archive is the only copy and a viewer opened later
backfills from it.

## State

The path works end to end on a real pull request: signature verified, private repository checked out
into `app/`, install, `build:spa` / `size-gate`, log archived, both checks reported with a signed
link.

Triggering is draft-based. The App is still missing `pull_requests: write`, so it cannot apply the
`ci:build` label itself; that label survives only as a "run it now" switch.

Required status checks are not enabled on the private repository yet.

## License

[MIT](./LICENSE)
