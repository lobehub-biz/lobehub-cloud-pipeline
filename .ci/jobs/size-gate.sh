#!/usr/bin/env bash
# The "File Size Gate" of `pr-gates`, as a job of its own. Only for a job list that still names it.
exec bun run .agents/scripts/check/size-gate.ts --base "origin/$BASE"
