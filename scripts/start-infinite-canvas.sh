#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/.dsh-home/vendor/infinite-canvas/node_modules/@basketikun/infinite-canvas/dist/index.js"
NODE="$ROOT/.tools/node/bin/node"
DATA="$ROOT/.dsh-home/infinite-canvas-data"
if lsof -nP -iTCP:17371 -sTCP:LISTEN >/dev/null 2>&1; then exit 0; fi
mkdir -p "$DATA"
nohup "$NODE" "$APP" serve --data-dir "$DATA" --port 17371 >> "$DATA/service.log" 2>&1 < /dev/null &
echo $! > "$DATA/service.pid"
