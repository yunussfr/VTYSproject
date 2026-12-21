\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS vtysp.davranis_kume_kosulari (
    kosu_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    egitim_zamani timestamptz NOT NULL DEFAULT clock_timestamp(),
    algoritma text NOT NULL,
    veri_imzasi text NOT NULL,
    musteri_sayisi integer NOT NULL CHECK (musteri_sayisi >= 3),
    merkezler jsonb NOT NULL,
    harita_merkezleri jsonb NOT NULL,
    inertia double precision NOT NULL CHECK (inertia >= 0)
);

CREATE TABLE IF NOT EXISTS vtysp.davranis_uzay_koordinatlari (
    musteri_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    x double precision NOT NULL,
    y double precision NOT NULL,
    z double precision NOT NULL,
    uniqueness_score double precision NOT NULL CHECK (uniqueness_score BETWEEN 0 AND 1),
    cluster_id smallint NOT NULL CHECK (cluster_id BETWEEN 0 AND 2)
);

CREATE INDEX IF NOT EXISTS davranis_uzay_kume_idx
    ON vtysp.davranis_uzay_koordinatlari (cluster_id, uniqueness_score DESC);

CREATE TABLE IF NOT EXISTS vtysp.davranis_uzay_baglari (
    kaynak_musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.davranis_uzay_koordinatlari ON DELETE CASCADE,
    hedef_musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.davranis_uzay_koordinatlari ON DELETE CASCADE,
    weight double precision NOT NULL CHECK (weight BETWEEN 0 AND 1),
    PRIMARY KEY (kaynak_musteri_id, hedef_musteri_id),
    CHECK (kaynak_musteri_id COLLATE "C" < hedef_musteri_id COLLATE "C")
);

CREATE INDEX IF NOT EXISTS davranis_uzay_bag_hedef_idx
    ON vtysp.davranis_uzay_baglari (hedef_musteri_id);

COMMIT;
