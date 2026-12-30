#!/usr/bin/env bash
# Production web build; the dist is uploaded by finish.ts afterwards.
set -euo pipefail

bun run build:spa

# Present after lobehub-biz/lobehub-cloud#4297 lands; verify Home boots cleanly on the built SPA.
if [ -f scripts/smoke-spa-home.mts ]; then
  if sudo -n true 2>/dev/null; then
    pnpm --dir lobehub exec playwright install --with-deps chromium-headless-shell
  else
    pnpm --dir lobehub exec playwright install chromium-headless-shell
  fi
  bun run smoke:spa:home
fi
