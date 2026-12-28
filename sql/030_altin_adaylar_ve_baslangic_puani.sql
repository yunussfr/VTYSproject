\set ON_ERROR_STOP on
BEGIN;

ALTER TABLE vtysp.vitrin_puanlari ALTER COLUMN baslangic SET DEFAULT 50;
UPDATE vtysp.vitrin_puanlari SET baslangic = 50 WHERE baslangic <> 50;

INSERT INTO vtysp.kampanyalar (kampanya_id, para_birimi, aktif, butce)
VALUES ('altin-aday', 'TRY', true, 10000000) ON CONFLICT DO NOTHING;

INSERT INTO vtysp.kombinasyonlar (kombinasyon_id, kampanya_id, indirim_tutari, minimum_sepet_tutari)
VALUES ('altin-10', 'altin-aday', 10, 100), ('altin-25', 'altin-aday', 25, 250)
ON CONFLICT DO NOTHING;

INSERT INTO vtysp.kuponlar (kupon_id, kombinasyon_id, atanabilir)
VALUES ('altin-10', 'altin-10', true), ('altin-25', 'altin-25', true)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS vtysp.altin_adaylar (
    sira smallint PRIMARY KEY CHECK (sira > 0),
    kupon_id vtysp.kimlik NOT NULL UNIQUE REFERENCES vtysp.kuponlar(kupon_id)
);

INSERT INTO vtysp.altin_adaylar (sira, kupon_id)
VALUES (1, 'altin-10'), (2, 'altin-25') ON CONFLICT DO NOTHING;

COMMIT;
