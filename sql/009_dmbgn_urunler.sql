\set ON_ERROR_STOP on
BEGIN;

-- DMBGN item_df ürünleri. Ürün–kombinasyon bağı, ürünün kaynak kuponun oturumunda sepete
-- eklenmesi veya sipariş edilmesinden gelir (scripts/dmbgn_urunler.py).
ALTER TABLE vtysp.urunler ADD COLUMN IF NOT EXISTS kaynak text;
ALTER TABLE vtysp.urunler ADD COLUMN IF NOT EXISTS kaynak_urun_id text;
ALTER TABLE vtysp.urun_kombinasyonlari ADD COLUMN IF NOT EXISTS oturum_davranisi integer
    CHECK (oturum_davranisi IS NULL OR oturum_davranisi > 0);
CREATE UNIQUE INDEX IF NOT EXISTS urunler_kaynak_urun_idx ON vtysp.urunler (kaynak, kaynak_urun_id);
CREATE INDEX IF NOT EXISTS urun_kombinasyonlari_kombinasyon_idx ON vtysp.urun_kombinasyonlari (kombinasyon_id);

SELECT NOT EXISTS (SELECT FROM vtysp.urunler WHERE kaynak = 'dmbgn') AS dmbgn_urun_eksik \gset
\if :dmbgn_urun_eksik
CREATE TEMP TABLE dmbgn_urun (
    urun_id text PRIMARY KEY, kaynak_urun_id text NOT NULL, kategori_id text,
    marka_id text, fiyat_seviyesi integer
) ON COMMIT DROP;
CREATE TEMP TABLE dmbgn_urun_bag (
    urun_id text, kombinasyon_id text, oturum_davranisi integer, PRIMARY KEY (urun_id, kombinasyon_id)
) ON COMMIT DROP;
\copy dmbgn_urun FROM PROGRAM 'gzip -dc examples/dmbgn/urunler.csv.gz' CSV HEADER
\copy dmbgn_urun_bag FROM PROGRAM 'gzip -dc examples/dmbgn/urun_kombinasyonlari.csv.gz' CSV HEADER

INSERT INTO vtysp.urunler (urun_id, ad, kategori_id, marka_id, fiyat_seviyesi, kaynak, kaynak_urun_id)
SELECT urun_id, 'Ürün ' || kaynak_urun_id, kategori_id, marka_id, fiyat_seviyesi, 'dmbgn', kaynak_urun_id
FROM dmbgn_urun
ON CONFLICT (urun_id) DO NOTHING;

INSERT INTO vtysp.urun_kombinasyonlari (urun_id, kombinasyon_id, esleme_kaynagi, oturum_davranisi)
SELECT b.urun_id, b.kombinasyon_id, 'dmbgn_oturum', b.oturum_davranisi
FROM dmbgn_urun_bag b JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
ON CONFLICT (urun_id, kombinasyon_id) DO NOTHING;
\endif

ANALYZE vtysp.urunler;
ANALYZE vtysp.urun_kombinasyonlari;
COMMIT;
