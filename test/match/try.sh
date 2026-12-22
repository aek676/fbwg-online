#!/usr/bin/env bash
# Play against yourself in two windows. Usage: mise run try [ping ms] [jitter ms] [loss %]
set -euo pipefail
here=$(dirname "$(realpath "$0")")
bun "$here/../../scripts/build.ts"
exec "$here/net.sh" $((${1:-50} / 2)) "${2:-5}" "${3:-0}" bun "$here/try.ts"
