#!/bin/sh
# Python ve PostgreSQL testlerini geçici bir veritabanında çalıştırır; bitince veritabanını siler.
# Kullanım (proje kökünden, `docker compose up -d` çalışırken):  sh tests/calistir.sh [unittest argümanları]
set -eu
db="gecici_test_$$"
sql() { docker compose exec -T db psql -X -q -U vtys -d vtys -c "$1"; }
sql "CREATE DATABASE $db"
trap 'sql "DROP DATABASE IF EXISTS $db WITH (FORCE)"' EXIT
docker compose run --rm -T -e PGDATABASE="$db" migrate >/dev/null
docker compose run --rm -T --no-deps -v "$PWD:/src:ro" -w /src -e PYTHONDONTWRITEBYTECODE=1 \
  -e VTYS_TEST_DSN="host=db dbname=$db user=vtys password=${POSTGRES_PASSWORD:-local-demo-only}" \
  app python -m unittest ${*:-discover -s tests}
node tests/test_offer_card.cjs
