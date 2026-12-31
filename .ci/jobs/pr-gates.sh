#!/usr/bin/env bash
# Every cheap check of a pull request, one checkout: each needs seconds, while a job of its own
# spends about two minutes on setup. Every gate runs even when an earlier one failed, so a push
# does not have to be repeated to see the rest; the job fails if any of them did.
set -uo pipefail

jobs=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
rc=0
gate() {
  local name=$1
  shift
  echo ""
  echo "--- $name"
  "$@" || { rc=1; echo "::error title=$name::failed"; }
}

# First: the test jobs are already waiting for what this publishes (`wait-scope.sh`).
gate "PR Scope" bash "$jobs/pr-scope.sh"
gate "Submodule on canary" bash "$jobs/check-submodule.sh"
# New files over 800 lines, or files this PR pushes over 800, fail; growth of legacy over-limit
# files is a warning (source-layout skill §3).
gate "File Size Gate" bun run .agents/scripts/check/size-gate.ts --base "origin/$BASE"
# A changed Cloud model needs a getTestCloudDB() test; node builtins only.
gate "Model PG Tests" bun run check:model-pg-tests --base "origin/$BASE"
# @lobechat/workspace and @lobechat/channel must resolve in the OSS tree alone.
gate "Workspace Package Boundary" bun run check:workspace-boundary
gate "Channel Package Boundary" bun run check:channel-boundary
gate "Skill links" bun run .agents/scripts/skill-inventory.mts --check
gate "AGENTS.md is generated" bun run .agents/scripts/agents-md.mts --check
gate "Agent file paths" bun run .agents/scripts/agent-file-paths.mts
# Present after the paired Cloud PR lands; exercises the actual native scope shell.
if [ -f .agents/scripts/pr-scope.test.ts ]; then
  gate "PR Scope policy" bunx vitest run --silent='passed-only' .agents/scripts/pr-scope.test.ts
fi

exit $rc
