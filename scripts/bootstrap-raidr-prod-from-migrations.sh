#!/usr/bin/env bash
# Create database raidr_prod (if missing) and apply prisma/migrations + idempotent SQL.
# Run on VPS from ~/raidr-backend-prod:
#   chmod +x scripts/bootstrap-raidr-prod-from-migrations.sh
#   ./scripts/bootstrap-raidr-prod-from-migrations.sh
#
# Note: migrations are SCHEMA only (tables, columns, indexes). They do not restore
# users, merchants, or Store catalog — use backup restore or seed scripts for that.
set -euo pipefail

ROOT="${1:-$HOME/raidr-backend-prod}"
cd "$ROOT"

PROD_DB_URL='postgresql://raidr_user:raidr_password@postgres:5432/raidr_prod?schema=public'
PG_CONTAINER="${PG_CONTAINER:-raidr_postgres}"
API_CONTAINER="${API_CONTAINER:-raidr_api}"

echo "==> Ensure database raidr_prod exists"
docker exec "$PG_CONTAINER" psql -U raidr_user -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT 1 FROM pg_database WHERE datname = 'raidr_prod';" | grep -q 1 || \
  docker exec "$PG_CONTAINER" psql -U raidr_user -d postgres -v ON_ERROR_STOP=1 -c \
  "CREATE DATABASE raidr_prod OWNER raidr_user;"

if [[ -f .env ]]; then
  if grep -q '^DATABASE_URL=' .env; then
    sed -i.bak "s|^DATABASE_URL=.*|DATABASE_URL=\"$PROD_DB_URL\"|" .env
  else
    echo "DATABASE_URL=\"$PROD_DB_URL\"" >> .env
  fi
fi

echo "==> Recreate API so DATABASE_URL=raidr_prod (compose override)"
docker compose up -d --no-deps --force-recreate api
sleep 4
docker exec "$API_CONTAINER" printenv DATABASE_URL

run_sql() {
  local file="$1"
  echo "==> prisma db execute: $file"
  docker exec -e DATABASE_URL="$PROD_DB_URL" "$API_CONTAINER" \
    npx prisma db execute --file "$file" --schema prisma/schema.prisma || true
}

echo "==> Idempotent SQL (same as docker-entrypoint)"
run_sql scripts/fix-user-model-columns.sql
run_sql scripts/fix-profile-preferences-schema.sql
run_sql scripts/apply-single-player-schema.sql

echo "==> Clear failed migration flags (P3009), then migrate deploy"
for _ in 1 2 3; do
  docker exec -e DATABASE_URL="$PROD_DB_URL" "$API_CONTAINER" \
    npx prisma migrate resolve --rolled-back 20261010120000_single_player_phase2_ownership \
    2>/dev/null || true
done

if ! docker exec -e DATABASE_URL="$PROD_DB_URL" "$API_CONTAINER" npx prisma migrate deploy; then
  echo "==> migrate deploy failed — baseline + retry (legacy raidr_prod)"
  docker exec -e DATABASE_URL="$PROD_DB_URL" "$API_CONTAINER" sh scripts/emergency-prod-db-fix.sh
  docker exec -e DATABASE_URL="$PROD_DB_URL" "$API_CONTAINER" npx prisma migrate deploy
fi

echo "==> Verify"
docker exec "$PG_CONTAINER" psql -U raidr_user -d raidr_prod -c \
  'SELECT COUNT(*) AS users FROM "User"; SELECT COUNT(*) AS store_rows FROM "Store";'
docker exec "$PG_CONTAINER" psql -U raidr_user -d raidr_prod -c \
  'SELECT id FROM "SinglePlayerGameConfig" LIMIT 1;' || true

echo "Done. Schema is on raidr_prod. To load Store avatars: docker exec $API_CONTAINER node scripts/seedAvatars.js (optional)."
echo "User accounts are NOT in migrations — restore pg dump or users re-register."