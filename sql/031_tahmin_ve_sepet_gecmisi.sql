\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS vtysp.aday_tahmin_gecmisi (
    tahmin_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    cluster_id integer REFERENCES vtysp.musteri_kumeleri (cluster_id),
    sonuc jsonb NOT NULL,
    CHECK ((musteri_id IS NULL) <> (cluster_id IS NULL))
);
CREATE INDEX IF NOT EXISTS aday_tahmin_musteri_idx ON vtysp.aday_tahmin_gecmisi (musteri_id, tahmin_id DESC);
CREATE INDEX IF NOT EXISTS aday_tahmin_kume_idx ON vtysp.aday_tahmin_gecmisi (cluster_id, tahmin_id DESC);

CREATE TABLE IF NOT EXISTS vtysp.vitrin_sepet_cikarmalari (
    cikarma_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id vtysp.kimlik NOT NULL REFERENCES vtysp.urunler (urun_id),
    adet integer NOT NULL CHECK (adet > 0),
    cikarma_zamani timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vitrin_sepet_cikarmalari_musteri_idx
    ON vtysp.vitrin_sepet_cikarmalari (musteri_id, cikarma_id DESC);

-- Ürün etiketi korunur. Üst kategoriye ait kupon alt kategoride de kullanılabilir.
CREATE OR REPLACE FUNCTION vtysp.kupon_kategorileri(kategori text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT CASE WHEN kategori = 'Soğuk Çay' THEN ARRAY[kategori, 'Çay'] ELSE ARRAY[kategori] END
$$;

COMMIT;
