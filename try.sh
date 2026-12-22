#!/usr/bin/env bash
# Play against yourself in two windows. Usage: ./try.sh [ping ms] [jitter ms] [loss %]
ping=${1:-50}
exec toolbox run -c fbwg "$(dirname "$(realpath "$0")")/test/net.sh" $((ping / 2)) "${2:-5}" "${3:-0}" \
  node "$(dirname "$(realpath "$0")")/test/try.js"
