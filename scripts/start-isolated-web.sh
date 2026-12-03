#!/bin/bash
# Start the isolated DeepSeek Harness web process so it survives the shell that launched it.
# PATH is rebuilt with the local Node bin exactly once. Do not prepend it again in the caller.
set -euo pipefail

ROOT="/Users/liuqiyuan/Documents/RSI/dsh-rsi"
NODE_BIN="$ROOT/.tools/node/bin"
DSH_HOME="$ROOT/.dsh-home"
LOG="$DSH_HOME/web-3180.log"
PIDFILE="$DSH_HOME/web-3180.pid"
PORT=3180

if [[ ! -x "$NODE_BIN/node" ]]; then
  echo "missing node at $NODE_BIN" >&2
  exit 1
fi

deduped="$NODE_BIN"
IFS=':' read -r -a parts <<< "${PATH:-/usr/bin:/bin}"
for part in "${parts[@]}"; do
  [[ -z "$part" || "$part" == "$NODE_BIN" ]] && continue
  deduped="$deduped:$part"
done
export PATH="$deduped"
export DSH_HOME
export DSH_AGENTS_HOME="$ROOT/.agents-home"
export DSH_TELEMETRY_DISABLED=1

mkdir -p "$DSH_HOME" "$DSH_AGENTS_HOME" "$ROOT/workspace"

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  if [[ "${1:-}" != "--replace" ]]; then
    echo "port $PORT is already in use. Re-run with --replace to stop the isolated listener first." >&2
    exit 1
  fi
  listener=$(lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN | head -n 1 || true)
  if [[ -n "$listener" ]]; then
    kill "$listener" || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || break
      sleep 0.3
    done
  fi
fi

cd "$ROOT/deepseek-harness"
before=0
if [[ -f "$LOG" ]]; then
  before=$(wc -l <"$LOG" | tr -d ' ')
fi
nohup "$NODE_BIN/node" --heapsnapshot-near-heap-limit=1 --report-on-fatalerror --import tsx/esm apps/cli/src/bin.ts web --no-open --port "$PORT" >>"$LOG" 2>&1 &
echo $! >"$PIDFILE"
disown || true

url=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  url=$(tail -n +"$((before + 1))" "$LOG" | grep 'dsh web:' | tail -n 1 || true)
  if [[ -n "$url" ]]; then
    break
  fi
  sleep 0.5
done
echo "pid $(cat "$PIDFILE")"
if [[ -n "$url" ]]; then
  printf '%s\n' "$url" | tee "$DSH_HOME/web-3180.url"
else
  echo "started, token not printed yet. See $LOG" >&2
fi
