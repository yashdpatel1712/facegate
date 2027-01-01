#!/usr/bin/env bash
# Demo: use a phone as the gate camera. The gate itself is simulated, nothing real opens.
# Usage: ./phone-camera.sh 192.168.1.5:8080
set -euo pipefail
cd "$(dirname "$0")"; . ./node-env.sh
url=${1:-}; [ -n "$url" ] || { echo "Usage: ./phone-camera.sh 192.168.1.5:8080   (the address the phone app shows)"; exit 1; }
[[ $url == *://* ]] || url="http://$url"
[[ $url =~ ^https?://[^/]+/?$ ]] && url="${url%/}/video"   # IP Webcam's video page
hostport=${url#*://}; hostport=${hostport%%/*}; hostport=${hostport##*@}; host=${hostport%%:*}; port=${hostport##*:}
[ "$port" != "$hostport" ] || { [[ $url == rtsp* ]] && port=554 || port=80; }
timeout 4 bash -c 'exec 3<>"/dev/tcp/$0/$1"' "$host" "$port" 2>/dev/null || { echo "Cannot reach the phone at $host:$port. Check that the app is running, both are on the same Wi-Fi (not guest Wi-Fi), and the address is right."; exit 1; }
data=edge/data/phone; (umask 077; mkdir -p "$data")
code=$(cd api && node --env-file=.env pair-phone.mjs)
URL=$url node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({camera: process.env.URL, relay_mode: "sim", auto_open: true}, null, 2), {mode: 0o600})' "$data/config.json"
apiport=$(sed -n 's/^PORT=//p' api/.env); cd edge
.venv/bin/python agent.py --data data/phone pair "$code" --server "http://127.0.0.1:${apiport:-4000}"
.venv/bin/python agent.py --data data/phone sync   # know everyone before the first frame
echo "Look at the phone camera. Results show here and on the Live gate page. Ctrl+C stops."
exec .venv/bin/python agent.py --data data/phone run
