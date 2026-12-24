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
const viewerBase = need('VIEWER_BASE');
// Everything is on the Access-protected host now: the token headers are not optional.
const access = {
  'CF-Access-Client-Id': need('CF_ACCESS_CLIENT_ID'),
  'CF-Access-Client-Secret': need('CF_ACCESS_CLIENT_SECRET'),
};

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

// The relay owns the check id and its App token. Reporting is retryable and a failed
// acknowledgement fails this step; it must never silently mark an open check done.
const status = process.env.JOB_STATUS;
const result = status === 'cancelled' ? 'cancelled' : status === 'failure' ? 'failure' : conclusion;
const run = need('RUN_URL');
const url = new URL(`${viewerBase}/done/${key}`);
url.searchParams.set('result', result);
url.searchParams.set('run', run);
// A job that scope told to skip exits 0; the check stays green, the run page says "skipped".
if (result === 'success' && env.CI_SKIPPED && existsSync(env.CI_SKIPPED)) url.searchParams.set('skipped', '1');
let accepted = false;
for (let attempt = 0; attempt < 3; attempt++) {
  const response = await fetch(url, {
    method: 'POST', headers: { ...access, 'x-ingest-sig': sign(key) }, redirect: 'manual',
  }).catch(() => undefined);
  if (response?.ok) { accepted = true; break; }
  if (response?.status === 409) throw new Error('execution was superseded; result was not applied');
  console.log(`::warning::relay result acknowledgement failed (${response?.status ?? 'network error'})`);
  await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
}
if (!accepted) throw new Error('relay did not acknowledge the check result');
console.log(`::notice::${job} ${result}`);
