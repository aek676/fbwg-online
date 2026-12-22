#!/usr/bin/env bash
# Creates the toolbox where the match test runs, with the packages of
# mise.match.toml. Only needed once.
set -euo pipefail
root=$(realpath "$(dirname "$0")/../..")
name=${FBWG_TOOLBOX:-fbwg}
podman container exists "$name" || toolbox create -y "$name"
toolbox run -c "$name" true # starts it
podman exec -u root -e HOME=/root -e MISE_TRUSTED_CONFIG_PATHS="$root" -w "$root" "$name" \
  "$(mise which mise 2> /dev/null || command -v mise)" -E match bootstrap packages apply --yes
