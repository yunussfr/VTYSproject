\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS demo.vitrin_sepeti (
    musteri_id demo.kimlik NOT NULL REFERENCES demo.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id demo.kimlik NOT NULL REFERENCES demo.urunler (urun_id),
    adet integer NOT NULL DEFAULT 1 CHECK (adet > 0),
    guncelleme_zamani timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (musteri_id, urun_id)
);

COMMIT;
