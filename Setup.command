#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH:/opt/homebrew/opt/python@3.12/bin:/usr/local/opt/python@3.12/bin"
for py in python3.12 python3.11 python3.13 python3; do
  if command -v "$py" >/dev/null && "$py" -c 'import sys; sys.exit(not (11 <= sys.version_info.minor <= 13 and sys.version_info.major == 3))'; then
    exec "$py" setup.py
  fi
done
echo "Install Python 3.12, Node 24+ and FFmpeg first. See README.md."
exit 1
