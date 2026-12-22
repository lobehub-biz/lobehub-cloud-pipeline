// Reporting step. Turns the collected log into the archive entry and the check run that carries
// its link. Runs with `if: always()`, so it must not depend on an earlier step succeeding.
import { createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const runToBuffer = async (file: string, args: string[]) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(file, args, { encoding: 'buffer', maxBuffer: 1 << 30 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout as Buffer),
    );
  });

const env = process.env;
const need = (name: string) => {
  const value = env[name];
  if (!value) throw new Error(`missing ${name}`);
  return value;
};

const api = 'https://api.github.com';
const sign = (message: string) => createHmac('sha256', need('RELAY_SECRET')).update(message).digest('hex');

const job = need('JOB');
const sha = need('SHA');
const key = need('LOG_KEY');
const failed = await readFile(need('CI_FAILED'), 'utf8').catch(() => '');
const stages = failed
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [name, code] = line.split(':');
    return { name, code };
  });
const conclusion = stages.length === 0 ? 'success' : 'failure';

import { redact } from '../packages/redact';

const log = redact((await readFile(need('CI_LOG')).catch(() => Buffer.from('(no output)\n'))).toString());
const archive = gzipSync(log, { level: 9 });
await writeFile(`${need('CI_LOG')}.gz`, archive);

// The finished check link outlives the run: 7 days, matching how long a build artifact is kept
// (the log object itself lives 30). The link issued while running stays at an hour.
const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
const sig = sign(`run/${sha}.${exp}`);
const viewerBase = need('VIEWER_BASE');
// Everything is on the Access-protected host now: the token headers are not optional.
const access = {
  'CF-Access-Client-Id': need('CF_ACCESS_CLIENT_ID'),
  'CF-Access-Client-Secret': need('CF_ACCESS_CLIENT_SECRET'),
};
const detailsUrl = `${viewerBase}/r/${sha}?exp=${exp}&sig=${sig}`;

const upload = await fetch(`${viewerBase}/put/${key}`, {
  method: 'PUT',
  headers: { ...access, 'x-ingest-sig': sign(key) },
  body: archive,
});
if (!upload.ok) {
  console.log(`::error::log upload failed (${upload.status}); tail follows`);
  console.log(String(log).split('\n').slice(-50).join('\n'));
}

// The build output goes next to the log: public GitHub artifacts are downloadable by any
// account, this bucket is not.
const appDir = process.env.APP_DIR ?? '.';
if (job === 'web-build' && existsSync(join(appDir, 'dist'))) {
  const bundleKey = `builds/${sha}/dist.tgz`;
  const bundle = gzipSync(await runToBuffer('tar', ['-cf', '-', '-C', appDir, 'dist']), { level: 6 });
  const pushed = await fetch(`${viewerBase}/put/${bundleKey}?type=application/gzip`, {
    method: 'PUT',
    headers: { ...access, 'x-ingest-sig': sign(bundleKey) },
    body: bundle,
  });
  if (!pushed.ok) console.log(`::warning::dist upload failed (${pushed.status})`);
}

// The `plain:` line is the one an agent fetches; the page link needs Access.
const plain = `${viewerBase}/log/${sha}/${job}?exp=${exp}&sig=${sig}`;
const summary =
  conclusion === 'success'
    ? `${job} passed. Log: ${detailsUrl}\n\nplain: ${plain}`
    : [
        `${job} failed at: ${stages.map((s) => `${s.name} (exit ${s.code})`).join(', ')}.`,
        `Log: ${detailsUrl}`,
        `plain: ${plain}`,
        `Run: ${env.RUN_URL}`,
      ].join('\n\n');

// The relay already opened this check before dispatching, so the run only closes it. The
// lookup keeps a fallback for a check that vanished (deleted, or the repo rewound).
const headers = {
  accept: 'application/vnd.github+json',
  authorization: `Bearer ${need('GH_TOKEN')}`,
  'content-type': 'application/json',
};
const repo = process.env.REPO || need('PRIVATE_REPO');
// The relay picks the name (a required ruleset may match one); this is only the fallback.
const name = process.env.CHECK_NAME || `relay / ${job}`;

const found = await fetch(
  `${api}/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`,
  { headers },
);
const found_runs = ((await found.json()) as { check_runs?: { details_url?: string; id: number }[] }).check_runs ?? [];
// A name alone can match the same job in another workflow; the details link identifies this one.
const existing = (found_runs.find((run) => run.details_url?.includes(need('LOG_KEY'))) ?? found_runs[0])?.id;

const body = JSON.stringify({
  name,
  head_sha: sha,
  status: 'completed',
  conclusion,
  details_url: detailsUrl,
  output: { title: conclusion === 'success' ? `${job} passed` : `${job} failed`, summary },
});

const closed = existing
  ? await fetch(`${api}/repos/${repo}/check-runs/${existing}`, { method: 'PATCH', headers, body })
  : await fetch(`${api}/repos/${repo}/check-runs`, { method: 'POST', headers, body });
if (!closed.ok) console.log(`::warning::could not close the check (${closed.status})`);

// Tell the room the archive is authoritative, and write the marker the watchdog reads: without
// it the watchdog closes this check again as timed out, over the result written above. Access
// answers a request without the token with a login redirect, which `fetch` does not count as
// an error, so check the status instead of only catching.
const finished = await fetch(`${viewerBase}/done/${key}?result=${conclusion}`, {
  method: 'POST',
  headers: { ...access, 'x-ingest-sig': sign(key) },
  redirect: 'manual',
}).catch(() => undefined);
if (!finished?.ok) console.log(`::warning::could not mark the run done (${finished?.status ?? 'network error'})`);

console.log(`::notice::${job} ${conclusion}`);
