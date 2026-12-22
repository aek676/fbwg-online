#!/usr/bin/env bash
# Runs a command between two simulated computers, "a" and "b", each with its own
# network. Usage: test/match/net.sh <one-way delay ms> <jitter ms> <loss %> <command...>
set -euo pipefail
for tool in pasta ip tc nft; do
  command -v $tool > /dev/null && continue
  [[ -f /run/.toolboxenv ]] && { echo "$tool is missing, run test/match/toolbox.sh" >&2; exit 1; }
  # Not installed here, so use the toolbox.
  exec toolbox run -c "${FBWG_TOOLBOX:-fbwg}" "$(realpath "$0")" "$@"
done
if [[ -z ${FBWG_NET:-} ]]; then
  export FBWG_NET=1
  # pasta gives us a private network with internet access and no real privileges.
  exec pasta --config-net --quiet --dns-forward 169.254.1.1 -- unshare -m "$0" "$@"
fi
delay=$1 jitter=$2 loss=$3; shift 3

# "ip netns" needs a writable /run: use a new one that keeps the old contents.
old=$(mktemp -d)
mount --rbind /run "$old"
mount -t tmpfs tmpfs /run
mkdir /run/netns
for dir in "$old"/*/; do
  name=$(basename "$dir")
  [[ $name == netns ]] && continue
  mkdir -p "/run/$name" && mount --rbind "$dir" "/run/$name"
done
echo "nameserver 169.254.1.1" > /run/fbwg-resolv.conf
mount --bind /run/fbwg-resolv.conf "$(realpath /etc/resolv.conf)"

sysctl -qw net.ipv4.ip_forward=1 2>/dev/null || echo 1 > /proc/sys/net/ipv4/ip_forward
nft add table ip nat
nft add chain ip nat post '{ type nat hook postrouting priority 100; }'
nft add rule ip nat post ip saddr 10.77.0.0/16 ip daddr != 10.77.0.0/16 masquerade
n=1
for side in a b; do
  ip netns add $side
  ip link add up-$side type veth peer name eth0 netns $side
  ip addr add 10.77.$n.1/24 dev up-$side
  ip link set up-$side up
  ip -n $side link set lo up
  ip -n $side addr add 10.77.$n.2/24 dev eth0
  ip -n $side link set eth0 up
  ip -n $side route add default via 10.77.$n.1
  # Outgoing traffic of each computer gets the whole one-way delay.
  ip netns exec $side tc qdisc add dev eth0 root netem delay ${delay}ms ${jitter}ms loss ${loss}%
  n=$((n + 1))
done
"$@"
