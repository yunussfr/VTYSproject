\set ON_ERROR_STOP on
BEGIN;

-- 1. Küme tekliflerinde hem kayıtlı model ortalaması hem doğrudan küme tanımlaması desteklensin.
ALTER TABLE vtysp.kume_teklifleri
    DROP CONSTRAINT IF EXISTS kume_teklifleri_skorlanan_kisi_sayisi_check,
    DROP CONSTRAINT IF EXISTS kume_teklifleri_yontem_check,
    DROP CONSTRAINT IF EXISTS kume_teklifleri_yontem_skor_chk;

ALTER TABLE vtysp.kume_teklifleri
    ADD CONSTRAINT kume_teklifleri_yontem_check
        CHECK (yontem IN ('kayitli_skor_ortalamasi_v1', 'elle_kume_tanimi_v1')),
    ADD CONSTRAINT kume_teklifleri_yontem_skor_chk
        CHECK (
            (yontem = 'kayitli_skor_ortalamasi_v1' AND skorlanan_kisi_sayisi > 0)
            OR (yontem = 'elle_kume_tanimi_v1' AND skorlanan_kisi_sayisi = 0)
        );

CREATE INDEX IF NOT EXISTS kume_teklifleri_aktif_kume_idx
    ON vtysp.kume_teklifleri (cluster_id, gecerlilik_bitisi DESC)
    WHERE karar = 'kabul';

-- 2. Müşterinin hangi kümede olduğunu tek noktadan belirleyen yardımcı fonksiyon.
-- Önce 3B uzay kümesine bakar; yoksa profildeki üyelik seviyesini kümeye eşler (varsayılan: 2 / Standart).
CREATE OR REPLACE FUNCTION vtysp.musteri_kumesi(p_musteri vtysp.kimlik)
RETURNS smallint LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT z.cluster_id FROM vtysp.musteri_uzay_koordinatlari z WHERE z.musteri_id = p_musteri),
        (SELECT m.cluster_id
         FROM vtysp.musteri_profilleri p
         JOIN vtysp.musteri_kumeleri m ON m.segment_adi = p.uyelik_seviyesi
         WHERE p.musteri_id = p_musteri),
        2::smallint
    );
$$;

-- 3. Küme kuponu için müşteri bazlı onay/ret kararları (3NF).
-- Onaylayan müşteri için standart teklif/atama oluşturulur ve siparişte kullanılabilir;
-- reddeden veya henüz onaylamayan müşteri bu kuponu kullanamaz.
CREATE TABLE IF NOT EXISTS vtysp.kume_teklif_kararlari (
    kume_teklif_id uuid NOT NULL REFERENCES vtysp.kume_teklifleri (teklif_id) ON DELETE CASCADE,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    karar text NOT NULL CHECK (karar IN ('kabul', 'ret')),
    karar_zamani timestamptz NOT NULL DEFAULT now(),
    teklif_id vtysp.kimlik UNIQUE REFERENCES vtysp.teklifler (teklif_id),
    PRIMARY KEY (kume_teklif_id, musteri_id),
    CHECK ((karar = 'kabul') = (teklif_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS kume_teklif_kararlari_musteri_idx
    ON vtysp.kume_teklif_kararlari (musteri_id, karar_zamani DESC);

COMMIT;
