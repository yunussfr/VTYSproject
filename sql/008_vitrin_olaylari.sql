\set ON_ERROR_STOP on
BEGIN;

-- Mağaza vitrinindeki müşteri hareketleri. Kupon olayları gösterilen teklife bağlanır;
-- olay zamanı teklifin demo saatinden bağımsız, gerçek kayıt zamanıdır.
CREATE TABLE IF NOT EXISTS vtysp.vitrin_olaylari (
    olay_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id vtysp.kimlik NOT NULL REFERENCES vtysp.urunler (urun_id),
    olay_turu text NOT NULL,
    teklif_id vtysp.kimlik REFERENCES vtysp.teklifler (teklif_id),
    olay_zamani timestamptz NOT NULL DEFAULT now(),
    siparis_tutari vtysp.tutar,
    indirimli boolean NOT NULL DEFAULT false,
    CONSTRAINT vitrin_olaylari_turu_chk
        CHECK (olay_turu IN (
            'urun_goruntuleme', 'sepete_ekle', 'siparis_ver',
            'kupon_gosterildi', 'kupon_reddedildi', 'baska_teklif_istendi', 'kupon_kabul_edildi'
        )),
    CONSTRAINT vitrin_olaylari_baglanti_chk
        CHECK (
            (olay_turu IN ('urun_goruntuleme', 'sepete_ekle')
                AND teklif_id IS NULL AND siparis_tutari IS NULL AND NOT indirimli)
            OR (olay_turu = 'siparis_ver'
                AND siparis_tutari IS NOT NULL AND siparis_tutari > 0
                AND (teklif_id IS NULL OR indirimli))
            OR (olay_turu IN ('kupon_gosterildi', 'kupon_reddedildi', 'baska_teklif_istendi', 'kupon_kabul_edildi')
                AND teklif_id IS NOT NULL AND siparis_tutari IS NULL AND NOT indirimli)
        )
);

CREATE INDEX IF NOT EXISTS vitrin_olaylari_musteri_zaman_idx
    ON vtysp.vitrin_olaylari (musteri_id, olay_zamani DESC, olay_id DESC);

CREATE INDEX IF NOT EXISTS vitrin_olaylari_davranis_idx
    ON vtysp.vitrin_olaylari (musteri_id, olay_turu, olay_zamani DESC)
    WHERE olay_turu IN ('sepete_ekle', 'siparis_ver');

COMMIT;
