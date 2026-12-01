#!/usr/bin/env bash
# Updates and restarts the self-hosted backend on the server. Run from the
# repository checkout on the server:
#   deploy/selfhost/deploy.sh            # pull, rebuild, migrate, restart
#   deploy/selfhost/deploy.sh --no-pull  # rebuild what is checked out
set -euo pipefail

cd "$(dirname "$0")/../.."
if [[ ! -f deploy/selfhost/.env ]]; then
	echo "deploy/selfhost/.env is missing; run: bun deploy/selfhost/init.ts --domain <your domain>" >&2
	exit 1
fi

compose=(docker compose -f deploy/selfhost/docker-compose.yml --profile tunnel)
# Cloud workspaces on EC2 add the gate, the egress proxy and housekeeping.
if grep -q '^SANDBOX_PROVIDER=aws' deploy/selfhost/.env; then
	compose+=(--profile aws)
fi

if [[ "${1:-}" != "--no-pull" ]]; then
	git pull --ff-only
fi

"${compose[@]}" build api
# `migrate` runs before api starts; up re-creates only what changed.
"${compose[@]}" up -d --remove-orphans
docker image prune -f >/dev/null
"${compose[@]}" ps
