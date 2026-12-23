-- Canlı veritabanında yerel geliştirme hesaplarını kapatır.
-- Yerel kurulumdaki "local-demo-only" / "1234" şifreli hesaplar internete açık ortamda kalmamalı.
-- Küçültülmüş kopyaya, Supabase'e yüklemeden önce uygulanır (bkz. deploy/README.md).
\set ON_ERROR_STOP on
BEGIN;
\ir ../sql/026_sunum_hesaplari.sql

-- Yerel personel hesapları silinir; canlıda yalnız sunum1 ve sunum2 kalır.
DELETE FROM vtysp.hesaplar
WHERE rol = 'personel'
  AND kullanici_adi NOT IN ('sunum1@kuponatolyesi.test', 'sunum2@kuponatolyesi.test');

-- Örnek müşteri hesapları kayıtlı kalır (geçmiş ve haritadaki işaretler için), ama
-- şifreleri bilinmeyen rastgele bir özetle değiştirilir.
UPDATE vtysp.hesaplar
SET sifre_ozeti = 'scrypt$16384$8$1$'
    || encode(sha256((random()::text || clock_timestamp()::text)::bytea), 'base64') || '$'
    || encode(sha256((random()::text || musteri_id)::bytea), 'base64')
WHERE rol = 'musteri';

-- Mağaza hesabı ("vitrin") uygulama açılırken VTYS_MAGAZA_ANAHTARI ile yeniden yazılır.
SELECT kullanici_adi, rol FROM vtysp.hesaplar ORDER BY rol, kullanici_adi;
COMMIT;
