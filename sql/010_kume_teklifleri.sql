\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS vtysp.kume_teklifleri (
    teklif_id uuid PRIMARY KEY,
    cluster_id smallint NOT NULL CHECK (cluster_id IN (0, 1, 2)),
    urun_id vtysp.kimlik NOT NULL,
    kombinasyon_id vtysp.kimlik NOT NULL,
    kupon_id vtysp.kimlik NOT NULL,
    indirim_tutari vtysp.tutar NOT NULL,
    minimum_sepet_tutari vtysp.tutar NOT NULL,
    para_birimi text NOT NULL,
    teklif_kesimi timestamptz NOT NULL,
    gecerlilik_baslangici timestamptz NOT NULL,
    gecerlilik_bitisi timestamptz NOT NULL,
    ortalama_skor numeric NOT NULL CHECK (ortalama_skor BETWEEN 0 AND 1),
    skorlanan_kisi_sayisi integer NOT NULL CHECK (skorlanan_kisi_sayisi > 0),
    kume_uye_sayisi integer NOT NULL CHECK (kume_uye_sayisi >= skorlanan_kisi_sayisi),
    yontem text NOT NULL CHECK (yontem = 'kayitli_skor_ortalamasi_v1'),
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    karar text CHECK (karar IN ('kabul', 'ret')),
    karar_zamani timestamptz,
    FOREIGN KEY (urun_id, kombinasyon_id) REFERENCES vtysp.urun_kombinasyonlari,
    FOREIGN KEY (kupon_id, kombinasyon_id) REFERENCES vtysp.kuponlar (kupon_id, kombinasyon_id),
    CHECK (gecerlilik_baslangici <= teklif_kesimi AND teklif_kesimi < gecerlilik_bitisi),
    CHECK ((karar IS NULL) = (karar_zamani IS NULL))
);
CREATE INDEX IF NOT EXISTS kume_teklifleri_kume_zaman_idx
    ON vtysp.kume_teklifleri (cluster_id, olusturma_zamani DESC);
COMMIT;
