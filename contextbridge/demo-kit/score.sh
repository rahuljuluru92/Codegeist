#!/usr/bin/env bash
# Scores a finished coding run against the hidden acceptance tests.
# Usage: ./score.sh <folder of a run>     e.g. ./score.sh ~/cb-runs/with-contextbridge
set -euo pipefail
RUN_DIR="${1:?Usage: ./score.sh <folder of a finished run>}"
KIT="$(cd "$(dirname "$0")" && pwd)"
cp "$KIT/acceptance/lockout.acceptance.test.ts" "$RUN_DIR/src/auth/lockout.acceptance.test.ts"
cd "$RUN_DIR"
[ -d node_modules ] || npm install --silent
npx vitest run src/auth/lockout.acceptance.test.ts --reporter=verbose || true
rm -f src/auth/lockout.acceptance.test.ts
