\set ON_ERROR_STOP on
BEGIN;

-- Müşteri profilini DMBGN kaynak ve canlı model girdi sözleşmesiyle uyumlu hale getir.
ALTER TABLE vtysp.musteri_profilleri
    ADD COLUMN IF NOT EXISTS cinsiyet text,
    ADD COLUMN IF NOT EXISTS yas_seviyesi smallint,
    ADD COLUMN IF NOT EXISTS alisveris_seviyesi smallint,
    ADD COLUMN IF NOT EXISTS toplam_siparis numeric(14,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS indirimli_siparis_sayisi integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS en_yuksek_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS en_dusuk_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS profil_kaynagi text NOT NULL DEFAULT 'panel';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'musteri_profilleri_cinsiyet_chk') THEN
        ALTER TABLE vtysp.musteri_profilleri
            ADD CONSTRAINT musteri_profilleri_cinsiyet_chk
            CHECK (cinsiyet IS NULL OR cinsiyet IN ('0', '1', 'default'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'musteri_profilleri_yas_chk') THEN
        ALTER TABLE vtysp.musteri_profilleri
            ADD CONSTRAINT musteri_profilleri_yas_chk
            CHECK (yas_seviyesi IS NULL OR yas_seviyesi BETWEEN 0 AND 8);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'musteri_profilleri_alisveris_chk') THEN
        ALTER TABLE vtysp.musteri_profilleri
            ADD CONSTRAINT musteri_profilleri_alisveris_chk
            CHECK (alisveris_seviyesi IS NULL OR alisveris_seviyesi IN (-1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'musteri_profilleri_tutar_chk') THEN
        ALTER TABLE vtysp.musteri_profilleri
            ADD CONSTRAINT musteri_profilleri_tutar_chk
            CHECK (toplam_siparis >= 0 AND indirimli_siparis_sayisi >= 0
                   AND en_yuksek_siparis >= 0 AND en_dusuk_siparis >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'musteri_profilleri_kaynak_chk') THEN
        ALTER TABLE vtysp.musteri_profilleri
            ADD CONSTRAINT musteri_profilleri_kaynak_chk
            CHECK (profil_kaynagi IN ('panel', 'vitrin', 'dmbgn'));
    END IF;
END $$;

-- Mağaza vitrininde DMBGN davranış türlerine karşılık gelen sepet (cart) ve sipariş (order) olaylarını tut.
ALTER TABLE vtysp.vitrin_olaylari
    ADD COLUMN IF NOT EXISTS siparis_tutari vtysp.tutar,
    ADD COLUMN IF NOT EXISTS indirimli boolean NOT NULL DEFAULT false;

DO $$
DECLARE
    rec record;
BEGIN
    FOR rec IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'vtysp.vitrin_olaylari'::regclass AND contype = 'c'
    LOOP
        EXECUTE format('ALTER TABLE vtysp.vitrin_olaylari DROP CONSTRAINT %I', rec.conname);
    END LOOP;
    ALTER TABLE vtysp.vitrin_olaylari
        ADD CONSTRAINT vitrin_olaylari_turu_chk
        CHECK (olay_turu IN (
            'urun_goruntuleme', 'sepete_ekle', 'siparis_ver',
            'kupon_gosterildi', 'kupon_reddedildi', 'baska_teklif_istendi', 'kupon_kabul_edildi'
        )),
        ADD CONSTRAINT vitrin_olaylari_baglanti_chk
        CHECK (
            (olay_turu IN ('urun_goruntuleme', 'sepete_ekle') AND teklif_id IS NULL AND siparis_tutari IS NULL AND NOT indirimli)
            OR (olay_turu = 'siparis_ver' AND siparis_tutari IS NOT NULL AND siparis_tutari > 0 AND (teklif_id IS NULL OR indirimli))
            OR (olay_turu IN ('kupon_gosterildi', 'kupon_reddedildi', 'baska_teklif_istendi', 'kupon_kabul_edildi')
                AND teklif_id IS NOT NULL AND siparis_tutari IS NULL AND NOT indirimli)
        );
END $$;

CREATE INDEX IF NOT EXISTS vitrin_olaylari_davranis_idx
    ON vtysp.vitrin_olaylari (musteri_id, olay_turu, olay_zamani DESC)
    WHERE olay_turu IN ('sepete_ekle', 'siparis_ver');

COMMIT;
