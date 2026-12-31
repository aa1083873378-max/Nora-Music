#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if [ ! -d "node_modules/express" ]; then
  npm ci
fi
exec node launch.mjs "$@"
