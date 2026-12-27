\set ON_ERROR_STOP on
BEGIN;

-- 025'in eklediği kategori_adi sütununu ürün adına göre doldurur (021'deki fiyat eşlemesiyle aynı yöntem).
-- Kupon girişindeki kategori listesi ve kategori kapsamlı kuponlar bu sütunu kullanır.
CREATE TEMP TABLE _urun_kategori_haritasi (
    ad text PRIMARY KEY,
    kategori_adi text NOT NULL CHECK (btrim(kategori_adi) <> '')
) ON COMMIT DROP;

\copy _urun_kategori_haritasi (ad, kategori_adi) FROM 'sql/urun_kategorileri.csv' CSV HEADER

UPDATE vtysp.urunler u
SET kategori_adi = k.kategori_adi
FROM _urun_kategori_haritasi k
WHERE u.ad = k.ad
  AND u.kategori_adi IS DISTINCT FROM k.kategori_adi;

COMMIT;
