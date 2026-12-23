#!/bin/sh
# Proje kökünden, postgres:17 imajındaki postgres kullanıcısıyla çalışır.
set -eu
dir=$(mktemp -d)
initdb -D "$dir/db" --locale=C -E UTF8 -A trust >/dev/null
pg_ctl -D "$dir/db" -o "-k $dir -c listen_addresses='' " -l "$dir/log" -w start
trap 'pg_ctl -D "$dir/db" -m fast -w stop' EXIT
psql -X -h "$dir" -d postgres -v ON_ERROR_STOP=1 \
    -f sql/001_init.sql -f sql/002_demo.sql -f sql/testler/sema_testi.sql \
    -f sql/003_ornek_parti.sql -f sql/004_autokdd.sql -f sql/testler/ornek_parti_testi.sql \
    -f sql/005_dmbgn_katalog.sql -f sql/006_musteri_uzayi.sql \
    -f sql/010_kume_teklifleri.sql -f sql/016_kaynak_dmbgn_ham.sql \
    -f sql/017_sema_ayrimi_ve_nf.sql \
    -c "SELECT table_schema, table_type, count(*) FROM information_schema.tables WHERE table_schema IN ('vtysp','kaynak') GROUP BY 1, 2 ORDER BY 1, 2;"
