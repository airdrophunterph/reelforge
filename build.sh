#!/usr/bin/env bash
# Builds Reelforge into one program: ./build.sh        (interface + program)
#                                    ./build.sh ui     (interface only)
#                                    ./build.sh app    (also the Mac app in dist/)
set -euo pipefail
cd "$(dirname "$0")"
[ -d web/node_modules ] || (cd web && npm ci)
(cd web && npx next build >../.build.log 2>&1) || { tail -40 .build.log; exit 1; }; rm -f .build.log
find api/ui -mindepth 1 ! -name .keep -delete; cp -R web/out/. api/ui/
[ "${1:-}" = ui ] && exit 0
mkdir -p bin; (cd api && go build -trimpath -ldflags "-s -w" -o ../bin/reelforge.new .); mv bin/reelforge.new bin/reelforge
[ "${1:-}" = app ] && desktop/build.sh
echo "built bin/reelforge"
