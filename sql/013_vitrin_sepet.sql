\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS vtysp.vitrin_sepeti (
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id vtysp.kimlik NOT NULL REFERENCES vtysp.urunler (urun_id),
    adet integer NOT NULL DEFAULT 1 CHECK (adet > 0),
    guncelleme_zamani timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (musteri_id, urun_id)
);

COMMIT;
