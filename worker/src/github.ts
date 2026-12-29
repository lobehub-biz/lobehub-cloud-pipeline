import type { Env } from './env';
import { recoverCheck } from './checkCreation';

const API = 'https://api.github.com';
// GitHub rejects requests without one; the fetch API does not add it.
const HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'lobehub-cloud-relay',
  'x-github-api-version': '2022-11-28',
} as const;

const b64url = (input: ArrayBuffer | string) => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};

const pemToKey = (pem: string) => {
  // WebCrypto has no `pkcs1` import format, so the secret must hold the PKCS#8 form GitHub's
  // PKCS#1 download converts to: `openssl pkcs8 -topk8 -nocrypt -in key.pem`. A PKCS#1 secret
  // fails here with "Unrecognized key import format".
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, '')
    .replace(/-----END [^-]+-----/, '')
    .replaceAll(/\s/g, '');
  const raw = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', raw, { hash: 'SHA-256', name: 'RSASSA-PKCS1-v1_5' }, false, ['sign']);
};

/** App JWT, 9 minutes, backdated 60s for clock skew. */
async function appJwt(env: Env): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: env.APP_ID }));
  const sig = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    await pemToKey(env.APP_PRIVATE_KEY),
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${b64url(sig)}`;
}

/** Installation token narrowed to one repository and the permissions a step needs. */
export async function installToken(
  env: Env,
  repo: string,
  permissions: Record<string, string>,
  knownInstallationId?: number,
): Promise<string> {
  const jwt = await appJwt(env);
  // The webhook payload carries the installation id; only look it up when it is missing.
  let id = knownInstallationId;
  if (!id) {
    const installation = await fetch(`${API}/repos/${repo}/installation`, {
      headers: { ...HEADERS, authorization: `Bearer ${jwt}` },
    });
    if (!installation.ok) throw new Error(`installation lookup failed: ${installation.status}`);
    id = ((await installation.json()) as { id: number }).id;
  }
  const token = await fetch(`${API}/app/installations/${id}/access_tokens`, {
    method: 'POST',
    headers: { ...HEADERS, authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
    body: JSON.stringify({ permissions, repositories: [repo.split('/')[1]] }),
  });
  if (!token.ok) throw new Error(`token exchange failed: ${token.status} ${await token.text()}`);

  return ((await token.json()) as { token: string }).token;
}

export interface CheckInput {
  externalId?: string;
  conclusion?: 'success' | 'failure' | 'cancelled' | 'skipped';
  status?: 'in_progress' | 'completed';
  detailsUrl?: string;
  summary: string;
  title: string;
}

export async function createCheck(env: Env, token: string, repo: string, sha: string, name: string, input: CheckInput) {
  const response = await fetch(`${API}/repos/${repo}/check-runs`, {
    method: 'POST',
    headers: { ...HEADERS, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      head_sha: sha,
      status: input.status ?? 'completed',
      ...(input.conclusion ? { conclusion: input.conclusion } : {}),
      details_url: input.detailsUrl,
      external_id: input.externalId,
      output: { title: input.title, summary: input.summary },
    }),
  });
  if (!response.ok) throw new Error(`check run failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { id: number }).id;
}

/**
 * Opening the checks one push needs. They are created together, and GitHub starts refusing a burst
 * of them, so a failure here is retried instead of silently dropping a stage.
 */
export async function createCheckRetrying(
  env: Env,
  token: string,
  repo: string,
  sha: string,
  name: string,
  input: CheckInput,
): Promise<number> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return input.externalId
        ? await recoverCheck({ repo, sha, name, externalId: input.externalId, appId: env.APP_ID, token }, () => createCheck(env, token, repo, sha, name, input))
        : await createCheck(env, token, repo, sha, name, input);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }

  throw lastError;
}

/**
 * Closes a check by name, whether or not the relay pre-created it. Used by the watchdog, which
 * cannot know the id it needs: the workflow normally closes the same check itself.
 */
/** Rewrites the summary of an open check. Used to record the pool once one accepts the job. */
/**
 * The pull request a commit belongs to. A rerun has only a sha, and the workflow needs the base ref
 * to diff against, so it is looked up rather than left empty.
 */
export async function pullFor(repo: string, sha: string, token: string) {
  const response = await fetch(`${API}/repos/${repo}/commits/${sha}/pulls`, {
    headers: { ...HEADERS, authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  if (!response.ok) return null;

  const list = (await response.json()) as {
    number: number;
    title?: string;
    user?: { login?: string };
    base?: { ref?: string; sha?: string };
    head?: { ref?: string };
  }[];
  const pull = list[0];
  if (!pull) return null;

  return { number: pull.number, title: pull.title, author: pull.user?.login, base: pull.base?.ref ?? null, baseSha: pull.base?.sha ?? null, headRef: pull.head?.ref ?? null };
}

export async function updateSummary(
  env: Env,
  token: string,
  repo: string,
  sha: string,
  name: string,
  summary: string,
) {
  const headers = { ...HEADERS, authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const found = await fetch(
    `${API}/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`,
    { headers },
  );
  // The list is already filtered by name and sha; the details url carries no log key to match on.
  const runs = ((await found.json()) as { check_runs?: { id: number }[] }).check_runs ?? [];
  const id = runs[0]?.id;
  if (!id) return;

  await fetch(`${API}/repos/${repo}/check-runs/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ output: { title: 'running', summary } }),
  });
}

export async function closeCheck(
  env: Env,
  token: string,
  repo: string,
  sha: string,
  name: string,
  input: CheckInput,
  /** Details-link fragment of the check to close; a name alone can match another workflow's. */
  match?: string,
) {
  const headers = { ...HEADERS, authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const found = await fetch(
    `${API}/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`,
    { headers },
  );
  const runs = ((await found.json()) as { check_runs?: { details_url?: string; id: number; app: { id: number } }[] }).check_runs ?? [];
  const owned = runs.filter((run) => run.app.id === Number(env.APP_ID));
  // The details link carries the sha last, with or without a project segment: `/r/<project>/<sha>?…`.
  const ours = (url?: string) => new RegExp(`/r/(?:[^/?#]+/)?${sha}(?:[?#]|$)`).test(url ?? '');
  const own = match ? owned.find((run) => run.details_url?.includes(match) || ours(run.details_url)) : owned[0];
  const id = own?.id;
  const body = JSON.stringify({
    name,
    head_sha: sha,
    status: 'completed',
    conclusion: input.conclusion,
    ...(input.detailsUrl ? { details_url: input.detailsUrl } : {}),
    output: { title: input.title, summary: input.summary },
  });
  const response = id
    ? await fetch(`${API}/repos/${repo}/check-runs/${id}`, { method: 'PATCH', headers, body })
    : await fetch(`${API}/repos/${repo}/check-runs`, { method: 'POST', headers, body });
  if (!response.ok) throw new Error(`check close failed: ${response.status} ${await response.text()}`);
}

export async function addLabel(env: Env, token: string, issue: number, label: string) {
  const response = await fetch(`${API}/repos/${env.PRIVATE_REPO}/issues/${issue}/labels`, {
    method: 'POST',
    headers: { ...HEADERS, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ labels: [label] }),
  });
  // A missing label only costs the next event its gate, so it must not fail the webhook.
  if (!response.ok) console.log(`label failed: ${response.status} ${await response.text()}`);
}

/**
 * Dispatches a job, retrying once. A dropped dispatch is invisible otherwise: the check exists, no
 * run ever does, and only the watchdog notices eighty minutes later.
 */
export async function dispatch(env: Env, repo: string, token: string, payload: Record<string, unknown>, eventType = 'build') {
  let last = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${API}/repos/${repo}/dispatches`, {
      method: 'POST',
      headers: { ...HEADERS, authorization: `Bearer ${token}` },
      body: JSON.stringify({ event_type: eventType, client_payload: payload }),
    });
    if (response.ok) return;

    last = `${response.status} ${await response.text()}`;
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  throw new Error(`dispatch failed twice: ${last}`);
}
