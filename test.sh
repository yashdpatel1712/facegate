#!/usr/bin/env bash
# All automatic tests. Uses only the separate *_test database, which is wiped on every run.
set -euo pipefail
cd "$(dirname "$0")"; . ./node-env.sh
if [ -d edge/.venv ]; then (cd edge && .venv/bin/python -m unittest); else echo "SKIPPED edge tests: install edge/.venv first (see README)"; fi
(cd api && npx tsc --noEmit -p . && npm test)
(cd web && npm run -s build && npm -s test && node --env-file=../api/.env e2e.mjs)
