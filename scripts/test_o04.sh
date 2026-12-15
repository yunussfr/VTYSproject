#!/bin/sh
# Linux, local Docker, Python with panel/requirements.txt. Run from the project root.
set -eu
dir=$(mktemp -d /tmp/vtys-o04.XXXXXXXX)
mkdir "$dir/socket"
db=''
cleanup() {
    if [ -n "$db" ]; then docker stop "$db" >/dev/null; fi
    rmdir "$dir/socket" "$dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

# The socket is inside a private directory. No TCP listener or existing DB is used.
db=$(docker run --rm -d --network none \
    -v "$dir/socket:/var/run/postgresql" -v "$PWD/sql:/work/sql:ro" \
    -v "$PWD/examples:/work/examples:ro" -w /work \
    -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 postgres -c listen_addresses='')
attempt=0
until docker exec "$db" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres'; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 30 ]; then docker logs "$db"; exit 1; fi
    sleep 1
done
docker exec "$db" psql -Xq -v ON_ERROR_STOP=1 -U postgres \
    -f sql/001_init.sql -f sql/002_demo.sql -f sql/003_b02.sql -f sql/004_autokdd.sql
export VTYS_TEST_DSN="host=$dir/socket dbname=postgres user=postgres"
python - <<'PY'
import unittest

suite = unittest.defaultTestLoader.discover("tests")
result = unittest.TextTestRunner(verbosity=2).run(suite)
if not result.wasSuccessful() or result.skipped or not result.testsRun:
    raise SystemExit("O04 doğrulaması eksik")
PY
actual=$(docker exec "$db" psql -X --csv -v ON_ERROR_STOP=1 -U postgres -f sql/o04_kanit.sql)
printf '%s\n' "$actual"
printf '%s\n' "$actual" | diff -u docs/o04-sonuc.csv -
