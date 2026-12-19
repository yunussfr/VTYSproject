\set ON_ERROR_STOP on
BEGIN;

-- Mevcut vtysp.kullanicilar tablosuna dokunmadan 3B uzay koordinatlarını tutan yardımcı tablo.
CREATE TABLE IF NOT EXISTS vtysp.musteri_uzay_koordinatlari (
    musteri_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    x double precision NOT NULL,
    y double precision NOT NULL,
    z double precision NOT NULL,
    uniqueness_score numeric(5,4) NOT NULL CHECK (uniqueness_score BETWEEN 0 AND 1),
    cluster_id smallint NOT NULL CHECK (cluster_id IN (0, 1, 2)),
    segment_adi text NOT NULL CHECK (segment_adi IN ('Premium', 'Yeni', 'Standart')),
    segment_etiketi text NOT NULL,
    guncelleme_zamani timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS musteri_uzay_kume_idx
    ON vtysp.musteri_uzay_koordinatlari (cluster_id, uniqueness_score DESC);

-- Müşteriler arasındaki korelasyon bağlarını tutan yardımcı tablo.
CREATE TABLE IF NOT EXISTS vtysp.musteri_korelasyon_baglari (
    kaynak_musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    hedef_musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    weight numeric(5,4) NOT NULL CHECK (weight BETWEEN 0 AND 1),
    PRIMARY KEY (kaynak_musteri_id, hedef_musteri_id),
    CHECK (kaynak_musteri_id < hedef_musteri_id)
);

CREATE INDEX IF NOT EXISTS musteri_korelasyon_hedef_idx
    ON vtysp.musteri_korelasyon_baglari (hedef_musteri_id);

CREATE INDEX IF NOT EXISTS musteri_korelasyon_weight_idx
    ON vtysp.musteri_korelasyon_baglari (weight DESC);

COMMIT;
