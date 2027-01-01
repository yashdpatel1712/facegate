#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"; . ./node-env.sh
[ -f api/.env ] || { echo "Run ./setup.sh first"; exit 1; }
port=$(sed -n 's/^PORT=//p' api/.env); echo "Open http://localhost:${port:-4000}"
cd api && npm run -s db   # adds what a newer version needs; existing data stays
exec npm start
