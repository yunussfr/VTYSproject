#!/bin/sh
# Proje kökünden, postgres:17 imajındaki postgres kullanıcısıyla çalışır.
set -eu
dir=$(mktemp -d)
initdb -D "$dir/db" --locale=C -E UTF8 -A trust >/dev/null
pg_ctl -D "$dir/db" -o "-k $dir -c listen_addresses='' " -l "$dir/log" -w start
trap 'pg_ctl -D "$dir/db" -m fast -w stop' EXIT
psql -X -h "$dir" -d postgres -v ON_ERROR_STOP=1 \
    -f sql/001_init.sql -f sql/002_demo.sql -f sql/test_o02.sql \
    -f sql/003_b02.sql -f sql/004_autokdd.sql -f sql/test_b02.sql \
    -c "SELECT table_schema, count(*) FROM information_schema.tables WHERE table_schema IN ('vtysp','kaynak') GROUP BY 1;"
