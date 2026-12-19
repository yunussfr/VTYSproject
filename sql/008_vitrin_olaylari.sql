\set ON_ERROR_STOP on
BEGIN;

-- Mağaza vitrinindeki müşteri hareketleri. Kupon olayları gösterilen teklife bağlanır;
-- olay zamanı teklifin demo saatinden bağımsız, gerçek kayıt zamanıdır.
CREATE TABLE IF NOT EXISTS vtysp.vitrin_olaylari (
    olay_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id vtysp.kimlik NOT NULL REFERENCES vtysp.urunler (urun_id),
    olay_turu text NOT NULL CHECK (olay_turu IN (
        'urun_goruntuleme', 'kupon_gosterildi', 'kupon_reddedildi',
        'baska_teklif_istendi', 'kupon_kabul_edildi')),
    teklif_id vtysp.kimlik REFERENCES vtysp.teklifler (teklif_id),
    olay_zamani timestamptz NOT NULL DEFAULT now(),
    CHECK ((olay_turu = 'urun_goruntuleme') = (teklif_id IS NULL))
);

CREATE INDEX IF NOT EXISTS vitrin_olaylari_musteri_zaman_idx
    ON vtysp.vitrin_olaylari (musteri_id, olay_zamani DESC, olay_id DESC);

COMMIT;
