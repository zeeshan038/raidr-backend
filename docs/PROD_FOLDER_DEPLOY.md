# Production folder (`~/raidr-backend-prod`)

This directory serves **https://backend.raidr-app.com** (port **5001**).

## Correct `docker-compose.yml` (must look like this)

```yaml
name: raidr-backend-prod
# container_name: raidr_api, raidr_postgres, raidr_redis
# ports: 5001, 5432, 6379
```

**Wrong for prod** (dev-only — never use in this folder):

```yaml
name: raidr-dev
container_name: raidr_api_dev
```

After `git pull`, verify:

```bash
cd ~/raidr-backend-prod
grep -E "^name:|container_name" docker-compose.yml | head -5
```

Expected:

```text
name: raidr-backend-prod
    container_name: raidr_api
    container_name: raidr_postgres
    container_name: raidr_redis
```

## Deploy / restart prod

```bash
cd ~/raidr-backend-prod
git pull origin main

docker compose up -d --build
docker ps --filter name=raidr_api
```

You must see **`raidr_api`** on **`0.0.0.0:5001->5001`**.

## `raidr_redis` already in use (name conflict)

This happens when **`raidr_redis` / `raidr_postgres` are already running** and Compose tries to create them again (often after renaming the compose project).

**Do not** `docker rm raidr_redis` if prod is live. Rebuild **API only**:

```bash
cd ~/raidr-backend-prod
docker compose build api
docker compose up -d --no-deps --build api
docker ps --filter name=raidr_api
```

Or use `sh scripts/compose-prod-up.sh` (detects existing redis/postgres).

Ensure compose project name is **`raidr-backend-prod`** (same as before), not `raidr-prod` or `raidr-dev`.

Do **not** run:

```bash
docker compose -f docker-compose.dev.yml ...
```

Dev overlay is only for **`~/raidr-backend`**.

## `.env` database (must match what exists in Postgres)

**`DATABASE_URL` for prod is set in `docker-compose.yml`** → **`raidr_prod`** (`@postgres:5432` inside Docker).

| Folder | `DATABASE_URL` (inside Docker) |
|--------|-------------------------------|
| `~/raidr-backend-prod` | `...@postgres:5432/raidr_prod` |
| `~/raidr-backend` (dev) | `...@postgres:5432/raidr_db` (dev overlay) |

**Fresh / empty `raidr_prod` — apply schema from migrations (not user data):**

```bash
cd ~/raidr-backend-prod
git pull origin main   # includes scripts/bootstrap-raidr-prod-from-migrations.sh
chmod +x scripts/bootstrap-raidr-prod-from-migrations.sh
./scripts/bootstrap-raidr-prod-from-migrations.sh
```

`prisma/migrations` create **tables and config rows** (e.g. `SinglePlayerGameConfig`). They do **not** contain historical **User** / **Store** rows. For that, restore `/root/raidr-backend_postgres_data_*.tar.gz` per [RESTORE_PROD_DB_VOLUME.md](./RESTORE_PROD_DB_VOLUME.md), or run `node scripts/seedAvatars.js` for catalog only.

Do **not** use `@188.245.72.1:5432` inside the prod API container.

After changing `.env` or compose, recreate API:

```bash
docker compose up -d --no-deps --force-recreate api
docker exec raidr_api printenv DATABASE_URL
```

## If prod folder still had dev compose (one-time cleanup)

If you accidentally ran dev compose from prod and have both stacks:

```bash
# Prod only — from ~/raidr-backend-prod after fixing docker-compose.yml
docker compose up -d --build

# Dev — only from ~/raidr-backend
cd ~/raidr-backend
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Never `docker compose down -v` on prod (deletes DB volume).

## Login / schema fixes

See [DEPLOY_SERVER_DB_FIX.md](./DEPLOY_SERVER_DB_FIX.md).
