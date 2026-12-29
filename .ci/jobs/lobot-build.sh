#!/usr/bin/env bash
# Lobot's CI: the Electron main, preload and renderer bundles. The workflow's Install step has
# already run `pnpm install` against lobot's own package.json; this is the rest of lobot's
# ci.yml job, which is a bundle build and nothing else.
exec pnpm run build:main
