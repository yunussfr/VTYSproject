\set ON_ERROR_STOP on
BEGIN;

-- Mağaza vitrinindeki müşteri hareketleri. Kupon olayları gösterilen teklife bağlanır;
-- olay zamanı teklifin demo saatinden bağımsız, gerçek kayıt zamanıdır.
CREATE TABLE IF NOT EXISTS demo.vitrin_olaylari (
    olay_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id demo.kimlik NOT NULL REFERENCES demo.kullanicilar (musteri_id) ON DELETE CASCADE,
    urun_id demo.kimlik NOT NULL REFERENCES demo.urunler (urun_id),
    olay_turu text NOT NULL CHECK (olay_turu IN (
        'urun_goruntuleme', 'kupon_gosterildi', 'kupon_reddedildi',
        'baska_teklif_istendi', 'kupon_kabul_edildi')),
    teklif_id demo.kimlik REFERENCES demo.teklifler (teklif_id),
    olay_zamani timestamptz NOT NULL DEFAULT now(),
    CHECK ((olay_turu = 'urun_goruntuleme') = (teklif_id IS NULL))
);

CREATE INDEX IF NOT EXISTS vitrin_olaylari_musteri_zaman_idx
    ON demo.vitrin_olaylari (musteri_id, olay_zamani DESC, olay_id DESC);

COMMIT;
