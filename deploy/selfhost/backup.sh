#!/usr/bin/env bash
# Writes a compressed Postgres dump to deploy/selfhost/backups/ and keeps the
# newest 14. Copy deploy/selfhost/.env somewhere safe as well: without its
# secrets the stored tokens in a dump cannot be read. Run nightly from cron:
#   0 3 * * * /home/ubuntu/paradev/deploy/selfhost/backup.sh
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p backups
file="backups/paradev-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose -f docker-compose.yml exec -T postgres \
	pg_dump -U postgres --no-owner main | gzip >"$file"
ls -1t backups/paradev-*.sql.gz | tail -n +15 | xargs -r rm --
echo "Wrote $file"
