\set ON_ERROR_STOP on
BEGIN;

-- 1. Ürün birim fiyatlarını veritabanına taşı (fiyat güvenliği sunucuda doğrulanır).
ALTER TABLE vtysp.urunler ADD COLUMN IF NOT EXISTS birim_fiyat numeric(10,2);

CREATE TEMP TABLE _urun_fiyat_haritasi (
    ad text PRIMARY KEY,
    birim_fiyat numeric(10,2) NOT NULL CHECK (birim_fiyat > 0)
) ON COMMIT DROP;

\copy _urun_fiyat_haritasi (ad, birim_fiyat) FROM 'sql/urun_fiyatlari.csv' CSV HEADER

UPDATE vtysp.urunler u
SET birim_fiyat = f.birim_fiyat
FROM _urun_fiyat_haritasi f
WHERE u.ad = f.ad
  AND (u.birim_fiyat IS NULL OR u.birim_fiyat <> f.birim_fiyat);

UPDATE vtysp.urunler
SET birim_fiyat = CASE
    WHEN urun_id = 'b02-urun' THEN 100.00
    WHEN urun_id = 'demo-urun-001' THEN 50.00
    WHEN fiyat_seviyesi IS NOT NULL AND fiyat_seviyesi > 0 THEN round((fiyat_seviyesi * 25.00)::numeric, 2)
    ELSE 100.00
END
WHERE birim_fiyat IS NULL;

ALTER TABLE vtysp.urunler ALTER COLUMN birim_fiyat SET DEFAULT 100.00;
ALTER TABLE vtysp.urunler ALTER COLUMN birim_fiyat SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'vtysp.urunler'::regclass AND conname = 'urunler_birim_fiyat_chk'
    ) THEN
        ALTER TABLE vtysp.urunler
            ADD CONSTRAINT urunler_birim_fiyat_chk CHECK (birim_fiyat > 0);
    END IF;
END $$;

-- 2. İptal edilebilir panel oturumları (çıkış, hesap silme ve şifre değişiminde anında geçersiz olur).
CREATE TABLE IF NOT EXISTS vtysp.panel_oturumlari (
    oturum_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kullanici_adi text NOT NULL REFERENCES vtysp.hesaplar (kullanici_adi) ON DELETE CASCADE,
    sifre_parmak_izi text NOT NULL,
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    son_gecerlilik timestamptz NOT NULL,
    iptal_zamani timestamptz,
    CHECK (son_gecerlilik >= olusturma_zamani),
    CHECK (iptal_zamani IS NULL OR iptal_zamani >= olusturma_zamani)
);

CREATE INDEX IF NOT EXISTS panel_oturumlari_kullanici_idx
    ON vtysp.panel_oturumlari (kullanici_adi, son_gecerlilik DESC)
    WHERE iptal_zamani IS NULL;

-- Vitrin yönetici oturumları da şifre değişiminde geçersiz olsun.
ALTER TABLE vtysp.vitrin_oturumlari ADD COLUMN IF NOT EXISTS sifre_parmak_izi text;

ANALYZE vtysp.urunler;
COMMIT;
