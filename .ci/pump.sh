#!/usr/bin/env bash
# Tails the log into the Durable Object so a viewer sees progress. Runs in the background and
# never fails the build: a dropped chunk is retried on the next tick, a dead worker is ignored.
set -uo pipefail

position=0
while [ ! -f "$CI_DONE" ]; do
  sleep 1
  [ -s "$CI_LOG" ] || continue

  size=$(stat -c%s "$CI_LOG" 2>/dev/null || stat -f%z "$CI_LOG" 2>/dev/null)
  [ -n "${size:-}" ] && [ "$size" -gt "$position" ] || continue

  tail -c "+$((position + 1))" "$CI_LOG" | head -c "$((size - position))" |
    bun "$(dirname "$0")/../packages/redact/index.ts" |
    curl -sS --fail-with-body -m 20 -H 'Expect:' -H "x-ingest-sig: $INGEST_SIG" \
      -H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" -H "CF-Access-Client-Secret: $CF_ACCESS_CLIENT_SECRET" \
      -X POST --data-binary @- "$INGEST_URL" || true

  position=$size
done
