#!/usr/bin/env bash
# Isolated test copy of Reelforge: its own database, files, port and a fake AI. It never opens your real data folder.
#   tests/stack.sh up      build everything and start on http://127.0.0.1:13100
#   tests/stack.sh app     rebuild and restart only the program
#   tests/stack.sh hosted  also start a web-version copy on 13200; connect the test copy to it with: tests/stack.sh link <reelforge://...>
#   tests/stack.sh down | reset
set -euo pipefail
cd "$(dirname "$0")/.."; S="$PWD/tests/.stack"; mkdir -p "$S"
export REELFORGE_HOME="$PWD" SECRET_KEY="" AUTH_RATE_MAX=100000 REELFORGE_FAKE_VOICE="${REELFORGE_FAKE_VOICE:-1}" OLLAMA_URL=http://127.0.0.1:11500 PATH="$PWD/tests/fixtures/bin:$PATH"
stop() { local p; [ -f "$S/$1.pid" ] || return 0; p=$(cat "$S/$1.pid"); rm -f "$S/$1.pid"; kill "$p" 2>/dev/null || return 0; for _ in $(seq 60); do kill -0 "$p" 2>/dev/null || return 0; sleep 0.2; done; kill -9 "$p" 2>/dev/null || true; }
start() { local n=$1; shift; nohup "$@" >"$S/$n.log" 2>&1 & echo $! >"$S/$n.pid"; }
wait_for() { for _ in $(seq 80); do curl -sf "$1" >/dev/null && return; sleep 0.25; done; echo "$1 did not answer"; exit 1; }
app() { stop app; (cd api && go build -o "$S/reelforge" .); REELFORGE_LINK_FILE="$S/link.json" DATA_DIR="$S/local" REELFORGE_CACHE="$S/cache" PORT=13100 start app "$S/reelforge"; wait_for http://127.0.0.1:13100/api/health; }
case "${1:-up}" in
  up) stop brain; start brain python3 tests/fixtures/fake_brain.py 11500; ./build.sh ui; app; echo "test copy: http://127.0.0.1:13100" ;;
  app) app ;;
  hosted) stop hosted; [ -x "$S/reelforge" ] || (cd api && go build -o "$S/reelforge" .)
    REELFORGE_MODE=hosted DATA_DIR="$S/hosted" PORT=13200 start hosted "$S/reelforge"; wait_for http://127.0.0.1:13200/api/health; echo "web version copy: http://127.0.0.1:13200" ;;
  link) REELFORGE_LINK_FILE="$S/link.json" "$S/reelforge" connect "$2" ;;
  down) for n in hosted app brain; do stop $n; done ;;
  reset) "$0" down; rm -rf "$S/local" "$S/hosted" "$S/cache" "$S/link.json" ;;
esac
