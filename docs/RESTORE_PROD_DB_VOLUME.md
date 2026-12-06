# Restore prod data (wrong Docker Postgres volume)

## Symptom

- Super Admin / `admin.raidr-app.com`: **0 merchants**, **~3 users**
- `docker exec raidr_postgres psql ... raidr_db`: **133 users**, **10 merchants**
- Postgres volume was switched to **`raidr-backend_postgres_data`** but API still uses `.env` → `raidr_prod` or `@188.245.72.1:5432`

## One command (on VPS)

```bash
cd ~/raidr-backend-prod
git fetch origin zeeshan-dev
git show origin/zeeshan-dev:scripts/prod-point-api-at-restored-db.sh > /tmp/fix.sh
chmod +x /tmp/fix.sh
/tmp/fix.sh
```

Or after pull:

```bash
cd ~/raidr-backend-prod
chmod +x scripts/prod-point-api-at-restored-db.sh
./scripts/prod-point-api-at-restored-db.sh
```

## Manual

1. `docker-compose.yml` — external volume + API env:

   ```yaml
   environment:
     - DATABASE_URL=postgresql://raidr_user:raidr_password@postgres:5432/raidr_db?schema=public
   volumes:
     postgres_data:
       external: true
       name: raidr-backend_postgres_data
   ```

2. `.env` — same `DATABASE_URL` (use `@postgres`, not `@188.245.72.1` inside Docker).

3. `docker compose up -d api --force-recreate`

4. Verify:

   ```bash
   curl -s http://127.0.0.1:5001/api/admin/dashboard/metrics -H "Authorization: Bearer TOKEN"
   ```

Backup tarball (already done): `/root/raidr-backend_postgres_data_*.tar.gz`

## Restore from Nov 2025 tarball (if volume has only ~6 users)

**Stop API + Postgres first.** Never `docker compose down -v`.

```bash
cd ~/raidr-backend-prod
docker compose stop api postgres

# Which volume is Postgres using now?
docker inspect raidr_postgres --format '{{range .Mounts}}{{.Name}} -> {{.Destination}}{{"\n"}}{{end}}'

# Ensure legacy volume exists
docker volume inspect raidr-backend_postgres_data >/dev/null 2>&1 || docker volume create raidr-backend_postgres_data

# Restore backup into that volume (adjust tarball filename)
docker run --rm \
  -v raidr-backend_postgres_data:/var/lib/postgresql/data \
  -v /root:/root:ro \
  alpine sh -c 'cd /var/lib/postgresql/data && tar xzf /root/raidr-backend_postgres_data_2026-11-02_2052.tar.gz'

cp docker-compose.prod-restored-db.yml docker-compose.yml   # or git pull + use root docker-compose.yml
grep DATABASE_URL docker-compose.yml   # must be raidr_db @ postgres

docker compose up -d postgres
sleep 5
docker exec raidr_postgres psql -U raidr_user -d raidr_db -c 'SELECT COUNT(*) AS users FROM "User";'
docker compose up -d --force-recreate api
docker exec raidr_api printenv DATABASE_URL
```

Expect **user count much higher than 6** (historically 133+ on this volume). If counts are still low, the tarball layout may nest one directory — list archive with `tar tzf ... | head` before extracting.
