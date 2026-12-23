-- Küçültülmüş kopyayı internete açık ortama hazırlar; Supabase'e yüklemeden önce
-- deploy/supabase_yukle.sh tarafından uygulanır.
--   1. Geliştirme sırasında elle denenmiş akışların müşteri, parti, skor ve teklif kayıtlarını siler.
--      Migration'ların kurduğu örnek kayıtlar (demo-musteri-001, b02-musteri) korunur.
--   2. Yerel geliştirme hesaplarını kapatır, yalnız canlı giriş hesaplarını (sunum1, sunum2) bırakır.
\set ON_ERROR_STOP on
BEGIN;

-- 1. Elle denenmiş kayıtlar (kimlik önekleriyle seçilir)
CREATE TEMP TABLE t_musteri ON COMMIT DROP AS
SELECT musteri_id FROM vtysp.kullanicilar
WHERE musteri_id ~ '^(o03-|o05-|vitrin-deneme-)' OR musteri_id ~ '^demo-[0-9a-f]{8,}$';

CREATE TEMP TABLE t_parti ON COMMIT DROP AS
SELECT DISTINCT r.parti_id FROM vtysp.parti_satirlari r
WHERE r.musteri_id IN (SELECT musteri_id FROM t_musteri)
  AND NOT EXISTS (SELECT 1 FROM vtysp.parti_satirlari d
                  WHERE d.parti_id = r.parti_id AND d.musteri_id NOT IN (SELECT musteri_id FROM t_musteri));

CREATE TEMP TABLE t_skor ON COMMIT DROP AS
SELECT skor_id FROM vtysp.skorlar WHERE parti_id IN (SELECT parti_id FROM t_parti);

CREATE TEMP TABLE t_teklif ON COMMIT DROP AS
SELECT teklif_id FROM vtysp.teklifler WHERE skor_id IN (SELECT skor_id FROM t_skor);

DELETE FROM vtysp.oduller WHERE teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.atamalar WHERE teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.kume_teklif_kararlari WHERE teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.puan_teklifleri WHERE onceki_teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.vitrin_olaylari WHERE teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.teklifler WHERE teklif_id IN (SELECT teklif_id FROM t_teklif);
DELETE FROM vtysp.skorlar WHERE skor_id IN (SELECT skor_id FROM t_skor);
DELETE FROM vtysp.hatalar WHERE kosu_id IN (SELECT kosu_id FROM vtysp.autokdd_kosulari WHERE parti_id IN (SELECT parti_id FROM t_parti));
DELETE FROM vtysp.parti_satirlari WHERE parti_id IN (SELECT parti_id FROM t_parti);
DELETE FROM vtysp.autokdd_kosulari WHERE parti_id IN (SELECT parti_id FROM t_parti);
DELETE FROM vtysp.veri_partileri WHERE parti_id IN (SELECT parti_id FROM t_parti);

DELETE FROM vtysp.vitrin_model_girdileri WHERE musteri_id IN (SELECT musteri_id FROM t_musteri);
DELETE FROM vtysp.kullanicilar WHERE musteri_id IN (SELECT musteri_id FROM t_musteri);

SELECT (SELECT count(*) FROM t_musteri) AS silinen_musteri, (SELECT count(*) FROM t_parti) AS silinen_parti,
       (SELECT count(*) FROM t_teklif) AS silinen_teklif;

-- 2. Hesaplar
\ir ../sql/026_canli_hesaplar.sql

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
