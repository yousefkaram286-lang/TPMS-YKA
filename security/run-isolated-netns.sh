#!/usr/bin/env bash
# Container-level egress restriction for the isolated test run.
#
# Creates a private network namespace whose only interface is loopback, proves
# that egress is actually gone, and only then runs the given command inside it.
# If the restriction cannot be established, or if anything is still reachable,
# it exits non-zero instead of continuing: a wrapper that silently runs without
# the restriction is worse than no wrapper.
#
#   security/run-isolated-netns.sh -- npm run start:isolated
#   security/run-isolated-netns.sh -- npm run test:safe
#
# Exit codes: 0 ran under the restriction; 2 usage; 3 namespaces unavailable;
# 4 egress still reachable.
set -euo pipefail

if [ "${1:-}" = "--" ]; then shift; fi
if [ "$#" -eq 0 ]; then
  echo "usage: $0 -- <command...>" >&2
  exit 2
fi

if ! unshare --net --map-root-user -- true 2>/dev/null; then
  echo "[netns] unprivileged network namespaces are unavailable here; refusing to run without the restriction" >&2
  exit 3
fi

exec unshare --net --map-root-user --fork -- bash -c '
set -euo pipefail

ip link set lo up

echo "[netns] loopback state:"
ip -o link show lo
echo "[netns] addresses:"
ip -o addr show
echo "[netns] routes:"
ip route show || true

# Any address-bearing interface other than loopback means the namespace is not
# isolated, so stop before running anything.
if ip -o addr show | awk "\$2 != \"lo\" && \$3 ~ /inet/ {print \$2}" | grep -q .; then
  echo "[netns] a non-loopback interface still has an address; refusing to continue" >&2
  ip -o addr show >&2
  exit 4
fi

if command -v getent >/dev/null 2>&1; then
  if getent hosts example.com >/dev/null 2>&1; then
    echo "[netns] DNS still resolves example.com; refusing to continue" >&2
    exit 4
  fi
  echo "[netns] DNS does not resolve, as intended"
fi

if command -v curl >/dev/null 2>&1; then
  if curl -sS -m 5 -o /dev/null https://example.com 2>/dev/null; then
    echo "[netns] external HTTPS is still reachable; refusing to continue" >&2
    exit 4
  fi
  echo "[netns] external HTTPS unreachable, as intended"
fi

exec "$@"
' bash "$@"
