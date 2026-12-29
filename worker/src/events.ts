/** What a project's webhook runs on: its repository, its base branch and its force-run label. */
export type RunRule = { repo: string; branch: string; label: string };

/**
 * Whether a webhook delivery starts a run. Only pull requests into the project's base branch do. A
 * push to main is a merge whose PR already ran every stage; `test.yml` covers main on a schedule. A
 * push also has no base to compare against, so the base-relative gates (`pr-gates`, `size-gate`)
 * fail on it.
 */
export function startsRun(event: string | null, body: Record<string, any>, rule: RunRule): boolean {
  if (event !== 'pull_request') return false;
  if (body.repository?.full_name !== rule.repo) return false;

  const pr = body.pull_request;
  if (!pr) return false;
  if (!['opened', 'synchronize', 'reopened', 'ready_for_review', 'labeled'].includes(body.action)) return false;
  if (pr.base?.ref !== rule.branch) return false;
  if (body.action === 'labeled' && body.label?.name !== rule.label) return false;

  // The label is a "run it now" switch, not an approval: nothing here is untrusted on a
  // private repository. Drafts are the only thing held back, until they are marked ready.
  const forced = body.action === 'labeled' && body.label?.name === rule.label;
  return !pr.draft || forced;
}
