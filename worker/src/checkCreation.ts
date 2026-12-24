/** GitHub may accept a create even when its response or our next write is lost. Recover it by id. */
export async function recoverCheck(options: {
  repo: string; sha: string; name: string; externalId: string; appId: string; token: string;
}, create: () => Promise<number>): Promise<number> {
  const response = await fetch(`https://api.github.com/repos/${options.repo}/commits/${options.sha}/check-runs?check_name=${encodeURIComponent(options.name)}&per_page=100`, {
    headers: { authorization: `Bearer ${options.token}`, accept: 'application/vnd.github+json', 'user-agent': 'lobehub-cloud-relay' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`check recovery lookup failed (${response.status})`);
  const { check_runs } = await response.json() as { check_runs: { id: number; external_id: string; app: { id: number } }[] };
  const found = check_runs.find((check) => check.external_id === options.externalId && check.app.id === Number(options.appId));
  return found?.id ?? create();
}
