BEGIN;
CREATE TABLE IF NOT EXISTS vtysp.vitrin_puanlari (
    musteri_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.kullanicilar ON DELETE CASCADE,
    baslangic smallint NOT NULL DEFAULT (floor(random()*100)::int + 1) CHECK (baslangic BETWEEN 1 AND 100),
    aktif_saniye bigint NOT NULL DEFAULT 0 CHECK (aktif_saniye >= 0),
    son_sinyal timestamptz,
    son_oturum uuid,
    FOREIGN KEY (son_oturum, musteri_id) REFERENCES vtysp.vitrin_oturumlari(oturum_id,musteri_id)
);
CREATE OR REPLACE FUNCTION vtysp.puan_baslat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO vtysp.vitrin_puanlari(musteri_id) VALUES (NEW.musteri_id) ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER puan_baslat AFTER INSERT ON vtysp.kullanicilar
    FOR EACH ROW EXECUTE FUNCTION vtysp.puan_baslat();
INSERT INTO vtysp.vitrin_puanlari(musteri_id) SELECT musteri_id FROM vtysp.kullanicilar ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS vtysp.urun_ilgisi (
    musteri_id vtysp.kimlik REFERENCES vtysp.kullanicilar ON DELETE CASCADE,
    urun_id vtysp.kimlik REFERENCES vtysp.urunler,
    ilk_goruntuleme timestamptz NOT NULL DEFAULT now(),
    begeni_zamani timestamptz,
    PRIMARY KEY (musteri_id, urun_id)
);
DO $$
BEGIN
    IF to_regclass('vtysp.vitrin_puan_ozeti') IS NULL THEN
        CREATE VIEW vtysp.vitrin_puan_ozeti AS
        SELECT p.musteri_id, p.baslangic, p.aktif_saniye, i.urun_sayisi, i.begeni_sayisi,
               p.baslangic + p.aktif_saniye / 60 + 2*i.urun_sayisi + 5*i.begeni_sayisi AS puan
        FROM vtysp.vitrin_puanlari p CROSS JOIN LATERAL (
            SELECT count(*) AS urun_sayisi, count(begeni_zamani) AS begeni_sayisi
            FROM vtysp.urun_ilgisi WHERE musteri_id=p.musteri_id
        ) i;
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS vtysp.puan_teklifleri (
    parti_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.veri_partileri ON DELETE CASCADE,
    teklif_puani bigint NOT NULL CHECK (teklif_puani >= 0),
    kaynak text NOT NULL CHECK (kaynak IN ('panel','vitrin')),
    onceki_teklif_id vtysp.kimlik UNIQUE REFERENCES vtysp.teklifler
);
CREATE INDEX IF NOT EXISTS teklifler_skor_idx ON vtysp.teklifler(skor_id);
COMMIT;
