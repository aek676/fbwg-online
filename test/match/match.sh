#!/usr/bin/env bash
# Plays an automatic match. Usage: mise run match [ping ms] [jitter ms] [loss %]
set -uo pipefail
here=$(dirname "$(realpath "$0")")
bun "$here/../../scripts/build.ts" || exit 1
delay=$((${1:-50} / 2)) jitter=${2:-5} loss=${3:-0.25}
play() { timeout -k 5 60 "$here/net.sh" "$delay" "$jitter" "$loss" bun "$here/play.ts" "$@" 2>&1; }

# One match at a time: two would slow each other down and spoil the latency.
exec 9> "/tmp/fbwg-match-$UID.lock"
flock 9

logs=$(mktemp -d); trap 'rm -r "$logs"' EXIT
status=0
# "move" measures latency, so it runs alone.
play move || status=1
play objects > "$logs/objects" & objects=$!
play rules > "$logs/rules" & rules=$!
wait $objects || status=1
wait $rules || status=1
cat "$logs/objects" "$logs/rules"
exit $status
