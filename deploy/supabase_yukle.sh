#!/bin/sh
# Yerel Compose veritabanından küçültülmüş canlı kopyayı üretir ve Supabase'e yükler.
# Kullanım (proje kökünden, `docker compose up -d db` çalışırken):
#   SUPABASE_DSN='postgresql://postgres.<ref>:<şifre>@aws-0-<bölge>.pooler.supabase.com:5432/postgres' \
#     sh deploy/supabase_yukle.sh
# SUPABASE_DSN verilmezse yalnız dökümü hazırlar. Geçici kopya veritabanı her durumda silinir.
set -eu
dump=${DUMP:-/tmp/kupon_atolyesi_canli.dump}
kopya="canli_kopya_$$"
psql_db() { docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U vtys "$@"; }
trap 'psql_db -d vtys -qc "DROP DATABASE IF EXISTS $kopya WITH (FORCE)"' EXIT

echo "1/4 Tam veritabanının geçici kopyası"
psql_db -d vtys -qc "CREATE DATABASE $kopya"
docker compose exec -T db sh -c "pg_dump -U vtys -d vtys -Fc | pg_restore -U vtys -d $kopya --no-owner"

echo "2/4 Küçültme, test kalıntıları ve canlı hesaplar"
psql_db -d "$kopya" < deploy/veri_kucult.sql
psql_db -d "$kopya" < deploy/test_kalintilari.sql
docker compose exec -T db mkdir -p /tmp/deploy /tmp/sql
docker compose cp deploy/canli_hesaplar.sql db:/tmp/deploy/canli_hesaplar.sql
docker compose cp sql/026_sunum_hesaplari.sql db:/tmp/sql/026_sunum_hesaplari.sql
psql_db -d "$kopya" -f /tmp/deploy/canli_hesaplar.sql
psql_db -d "$kopya" -qc "VACUUM FULL ANALYZE"
psql_db -d "$kopya" -Atc "SELECT 'Boyut: ' || pg_size_pretty(pg_database_size(current_database()))"

echo "3/4 Döküm: $dump"
docker compose exec -T db pg_dump -U vtys -d "$kopya" -Fc --no-owner --no-privileges > "$dump"
ls -lh "$dump"

if [ -z "${SUPABASE_DSN:-}" ]; then
  echo "SUPABASE_DSN verilmedi; yükleme atlandı."; exit 0
fi
echo "4/4 Supabase'e yükleme (vtysp ve kaynak şemaları yeniden kurulur)"
docker run --rm -i -e DSN="$SUPABASE_DSN" postgres:17 sh -c '
  psql -X -v ON_ERROR_STOP=1 "$DSN" -c "DROP SCHEMA IF EXISTS vtysp CASCADE" -c "DROP SCHEMA IF EXISTS kaynak CASCADE" &&
  pg_restore --no-owner --no-privileges --no-comments -d "$DSN" ' < "$dump"
docker run --rm -e DSN="$SUPABASE_DSN" postgres:17 psql -X "$DSN" -Atc \
  "SELECT 'Supabase boyutu: ' || pg_size_pretty(pg_database_size(current_database())); SELECT count(*) || ' hesap' FROM vtysp.hesaplar"
