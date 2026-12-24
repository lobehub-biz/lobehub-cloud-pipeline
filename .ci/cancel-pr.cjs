const { createHmac, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');

function targetFor(event, eventName, repo, secret, now = Date.now()) {
  if (eventName === 'pull_request_target' && event.action === 'closed') {
    if (event.pull_request?.base?.repo?.full_name !== repo) throw new Error('wrong target repository');
    return { sourceRepo: repo, pr: event.pull_request.number, sha: event.pull_request.head.sha, closedAt: event.pull_request.closed_at };
  }
  if (eventName !== 'repository_dispatch' || event.action !== 'cancel-pr') throw new Error('not a close event');
  const payload = event.client_payload;
  if (!payload || !secret || !Number.isSafeInteger(payload.pr) || payload.pr < 1 || !/^[\w.-]+\/[\w.-]+$/.test(payload.sourceRepo ?? '') || !/^[a-f0-9]{40}$/.test(payload.sha ?? '')) throw new Error('invalid cancellation payload');
  const ts = Number(payload.ts);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 300_000) throw new Error('stale cancellation');
  const expected = createHmac('sha256', secret).update(`cancel.${repo}.${payload.sourceRepo}.${payload.pr}.${payload.sha}.${payload.ts}`).digest('hex');
  const actual = String(payload.sig ?? '');
  if (!/^[a-f0-9]{64}$/.test(actual) || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) throw new Error('bad signature');
  return { sourceRepo: payload.sourceRepo, pr: payload.pr, dispatch: payload };
}

function related(run, target, repo, ownRun) {
  if (Number(run.id) === Number(ownRun) || run.name === 'Cancel closed PR CI' || run.status === 'completed') return false;
  if (['pull_request', 'pull_request_target'].includes(run.event)) {
    return target.sourceRepo === repo && (run.pull_requests ?? []).some((pr) => pr.number === target.pr);
  }
  return run.event === 'repository_dispatch' && (run.display_title ?? '').startsWith(`relay ${target.sourceRepo} pr=${target.pr} `);
}

async function cancelRuns({ repo, token, ownRun, target, request = fetch, isClosed, log = console.log }) {
  const api = `https://api.github.com/repos/${repo}`;
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-ci-cancel', 'x-github-api-version': '2022-11-28' };
  if (!await isClosed()) return 0;
  const selected = new Map();
  let cancelled = 0;
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
    for (let page = 1; ; page++) {
      if (page > 30) throw new Error(`too many active runs in ${status}; cancellation is incomplete`);
      const response = await request(`${api}/actions/runs?status=${status}&per_page=100&page=${page}`, { headers });
      if (!response.ok) throw new Error(`run lookup failed (${response.status})`);
      const { workflow_runs: runs } = await response.json();
      for (const run of runs) if (related(run, target, repo, ownRun)) selected.set(run.id, run);
      if (runs.length < 100) break;
    }
  }
  // List first, then mutate: cancelling page one must not shift page two out of reach.
  for (const run of selected.values()) {
    if (!await isClosed()) break;
    const stopped = await request(`${api}/actions/runs/${run.id}/cancel`, { method: 'POST', headers });
    if (!stopped.ok && stopped.status !== 409) throw new Error(`cancel ${run.id} failed (${stopped.status})`);
    cancelled++;
    log(`Cancelled ${run.html_url ?? run.id}`);
  }
  return cancelled;
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const target = targetFor(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), process.env.GITHUB_EVENT_NAME, repo, process.env.RELAY_SECRET);
  console.log(`Cancel remaining PR CI: ${target.sourceRepo}#${target.pr}`);
  const isClosed = async () => {
    let response;
    if (target.sourceRepo === repo) {
      response = await fetch(`https://api.github.com/repos/${repo}/pulls/${target.pr}`, { headers: {
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-ci-cancel',
      } });
      if (!response.ok) throw new Error(`PR state lookup failed (${response.status})`);
      const current = await response.json();
      return current.state === 'closed' && current.head.sha === (target.sha ?? target.dispatch.sha)
        && (target.closedAt ? current.closed_at === target.closedAt : Date.parse(current.closed_at) <= Number(target.dispatch.ts));
    }
    response = await fetch(`${process.env.VIEWER_BASE}/cancel-state`, { method: 'POST', headers: {
      'content-type': 'application/json', 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID,
      'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET,
    }, body: JSON.stringify({ ...target.dispatch, targetRepo: repo }) });
    if (!response.ok) throw new Error(`relay PR state lookup failed (${response.status})`);
    return (await response.json()).closed === true;
  };
  const count = await cancelRuns({ repo, token: process.env.GITHUB_TOKEN, ownRun: process.env.GITHUB_RUN_ID, target, isClosed });
  console.log(`Cancelled ${count} run(s)`);
}
module.exports = { targetFor, related, cancelRuns };
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
