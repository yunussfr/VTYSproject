\set ON_ERROR_STOP on
BEGIN;

-- 1. Ürün kategorisi adı (3NF görünüm ve kategori bazlı kupon eşlemesi için)
ALTER TABLE vtysp.urunler ADD COLUMN IF NOT EXISTS kategori_adi text;
CREATE INDEX IF NOT EXISTS urunler_kategori_adi_idx
    ON vtysp.urunler (kategori_adi) WHERE kategori_adi IS NOT NULL;

-- 2. Kapsamlı kuponlar: kişi / küme / herkes + ürün / kategori / tüm ürünler + süreli / tarihli veya süresiz sürekli
CREATE TABLE IF NOT EXISTS vtysp.kapsamli_kuponlar (
    kural_id uuid PRIMARY KEY,
    hedef_turu text NOT NULL CHECK (hedef_turu IN ('kisi', 'kume', 'herkes')),
    musteri_id vtysp.kimlik REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE CASCADE,
    cluster_id smallint REFERENCES vtysp.musteri_kumeleri(cluster_id) ON DELETE CASCADE,
    urun_kapsami text NOT NULL CHECK (urun_kapsami IN ('urun', 'kategori', 'tum_urunler')),
    urun_id vtysp.kimlik REFERENCES vtysp.urunler(urun_id) ON DELETE CASCADE,
    kategori_adi text,
    kombinasyon_id vtysp.kimlik NOT NULL REFERENCES vtysp.kombinasyonlar(kombinasyon_id),
    kupon_id vtysp.kimlik NOT NULL,
    surekli boolean NOT NULL DEFAULT false,
    gecerlilik_baslangici timestamptz NOT NULL DEFAULT now(),
    gecerlilik_bitisi timestamptz,
    puan_bedeli integer NOT NULL DEFAULT 0 CHECK (puan_bedeli >= 0),
    aktif boolean NOT NULL DEFAULT true,
    referans_musteri_id vtysp.kimlik REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE SET NULL,
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (kupon_id, kombinasyon_id) REFERENCES vtysp.kuponlar(kupon_id, kombinasyon_id),
    CHECK (
        (hedef_turu = 'kisi' AND musteri_id IS NOT NULL AND cluster_id IS NULL)
        OR (hedef_turu = 'kume' AND cluster_id IS NOT NULL AND musteri_id IS NULL)
        OR (hedef_turu = 'herkes' AND musteri_id IS NULL AND cluster_id IS NULL)
    ),
    CHECK (
        (urun_kapsami = 'urun' AND urun_id IS NOT NULL AND kategori_adi IS NULL)
        OR (urun_kapsami = 'kategori' AND kategori_adi IS NOT NULL AND btrim(kategori_adi) <> '' AND urun_id IS NULL)
        OR (urun_kapsami = 'tum_urunler' AND urun_id IS NULL AND kategori_adi IS NULL)
    ),
    CHECK (
        (surekli AND (gecerlilik_bitisi IS NULL OR gecerlilik_bitisi > gecerlilik_baslangici))
        OR (NOT surekli AND gecerlilik_bitisi IS NOT NULL AND gecerlilik_bitisi > gecerlilik_baslangici)
    )
);

CREATE INDEX IF NOT EXISTS kapsamli_kuponlar_aktif_idx
    ON vtysp.kapsamli_kuponlar (aktif, hedef_turu, urun_kapsami, olusturma_zamani DESC);
CREATE INDEX IF NOT EXISTS kapsamli_kuponlar_musteri_idx
    ON vtysp.kapsamli_kuponlar (musteri_id) WHERE musteri_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS kapsamli_kuponlar_kategori_idx
    ON vtysp.kapsamli_kuponlar (kategori_adi) WHERE kategori_adi IS NOT NULL;

-- 3. Kapsamlı kupon müşteri kararları (sürekli kuponlarda her yeni döngü/sipariş için ayrı kayıt oluşabilir)
CREATE TABLE IF NOT EXISTS vtysp.kapsamli_kupon_kararlari (
    karar_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kural_id uuid NOT NULL REFERENCES vtysp.kapsamli_kuponlar(kural_id) ON DELETE CASCADE,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE CASCADE,
    karar text NOT NULL CHECK (karar IN ('kabul', 'ret')),
    karar_zamani timestamptz NOT NULL DEFAULT now(),
    teklif_id vtysp.kimlik REFERENCES vtysp.teklifler(teklif_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS kapsamli_kupon_kararlari_kural_musteri_idx
    ON vtysp.kapsamli_kupon_kararlari (kural_id, musteri_id, karar_zamani DESC, karar_id DESC);
CREATE INDEX IF NOT EXISTS kapsamli_kupon_kararlari_teklif_idx
    ON vtysp.kapsamli_kupon_kararlari (teklif_id) WHERE teklif_id IS NOT NULL;

-- 4. Vitrinde teklif akışı yıldızlama ve gezinme sırası
CREATE TABLE IF NOT EXISTS vtysp.teklif_yildizlari (
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE CASCADE,
    skor_id vtysp.kimlik NOT NULL REFERENCES vtysp.skorlar(skor_id) ON DELETE CASCADE,
    yildizli boolean NOT NULL DEFAULT false,
    sira integer NOT NULL DEFAULT 1,
    guncelleme_zamani timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (musteri_id, skor_id)
);

-- 5. Puan harcama defteri (kupon seçimiyle harcanan puanlar; bakiye 0'ın altına düşmez)
CREATE TABLE IF NOT EXISTS vtysp.puan_harcamalari (
    harcama_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE CASCADE,
    puan integer NOT NULL CHECK (puan > 0),
    kupon_bedeli integer NOT NULL CHECK (kupon_bedeli >= 0),
    teklif_id vtysp.kimlik REFERENCES vtysp.teklifler(teklif_id) ON DELETE SET NULL,
    kural_id uuid REFERENCES vtysp.kapsamli_kuponlar(kural_id) ON DELETE SET NULL,
    urun_id vtysp.kimlik REFERENCES vtysp.urunler(urun_id) ON DELETE SET NULL,
    aciklama text NOT NULL CHECK (btrim(aciklama) <> ''),
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    UNIQUE (musteri_id, teklif_id)
);

CREATE INDEX IF NOT EXISTS puan_harcamalari_musteri_zaman_idx
    ON vtysp.puan_harcamalari (musteri_id, olusturma_zamani DESC, harcama_id DESC);

-- Kupon kabulü artık puan harcar (sipariş tamamlandığında +10/+15 puan kazanılır).
UPDATE vtysp.puan_kurallari
SET aktif = false
WHERE kural_kodu = 'kupon_kabul_edildi';

-- Canlı puan özeti görünümü: kazanılan puanlardan harcanan puanlar düşülür (en az 0).
CREATE OR REPLACE VIEW vtysp.vitrin_puan_ozeti AS
SELECT
    p.musteri_id,
    p.baslangic,
    p.aktif_saniye,
    coalesce(h.urun_sayisi, 0)::bigint AS urun_sayisi,
    coalesce(h.begeni_sayisi, 0)::bigint AS begeni_sayisi,
    greatest(
        0,
        p.baslangic
        + (p.aktif_saniye / 60) * coalesce((SELECT puan FROM vtysp.puan_kurallari WHERE kural_kodu = 'aktif_dakika' AND aktif), 1)
        + coalesce(h.davranis_puani, 0)
        - coalesce(s.harcanan_puan, 0)
    )::bigint AS puan,
    coalesce(h.sepet_sayisi, 0)::bigint AS sepet_sayisi,
    coalesce(h.siparis_sayisi, 0)::bigint AS siparis_sayisi,
    coalesce(h.indirimli_siparis_sayisi, 0)::bigint AS indirimli_siparis_sayisi,
    coalesce(h.kupon_kabul_sayisi, 0)::bigint AS kupon_kabul_sayisi,
    coalesce(h.davranis_puani, 0)::bigint AS davranis_puani,
    coalesce(s.harcanan_puan, 0)::bigint AS harcanan_puan
FROM vtysp.vitrin_puanlari p
LEFT JOIN LATERAL (
    SELECT
        count(*) FILTER (WHERE kural_kodu = 'urun_goruntuleme') AS urun_sayisi,
        count(*) FILTER (WHERE kural_kodu = 'urun_begen') AS begeni_sayisi,
        count(*) FILTER (WHERE kural_kodu = 'sepete_ekle') AS sepet_sayisi,
        count(*) FILTER (WHERE kural_kodu = 'siparis_ver') AS siparis_sayisi,
        count(*) FILTER (WHERE kural_kodu = 'indirimli_siparis') AS indirimli_siparis_sayisi,
        count(*) FILTER (WHERE kural_kodu = 'kupon_kabul_edildi') AS kupon_kabul_sayisi,
        coalesce(sum(puan), 0) AS davranis_puani
    FROM vtysp.puan_hareketleri
    WHERE musteri_id = p.musteri_id
) h ON true
LEFT JOIN LATERAL (
    SELECT coalesce(sum(puan), 0) AS harcanan_puan
    FROM vtysp.puan_harcamalari
    WHERE musteri_id = p.musteri_id
) s ON true;

-- Tek seferlik kapsamlı kuponlar da dolu_kuponlar fonksiyonuna dahil edilir (sürekli kuponlar hariç).
CREATE OR REPLACE FUNCTION vtysp.dolu_kuponlar(p_musteri text)
RETURNS TABLE (kupon_id text) LANGUAGE sql STABLE AS $$
    SELECT r.kupon_id::text FROM vtysp.kisisel_kupon_kayitlari r
    WHERE r.musteri_id=p_musteri AND (r.karar='kabul' OR r.gecerlilik_bitisi>now())
    UNION
    SELECT t.kupon_id::text FROM vtysp.kume_teklifleri t
    LEFT JOIN vtysp.kume_teklif_kararlari d
      ON d.kume_teklif_id=t.teklif_id AND d.musteri_id=p_musteri
    WHERE p_musteri <> '' AND t.karar='kabul' AND
      (d.karar='kabul' OR (t.cluster_id=vtysp.musteri_kumesi(p_musteri) AND t.gecerlilik_bitisi>now()))
    UNION
    SELECT kk.kupon_id::text FROM vtysp.kapsamli_kuponlar kk
    LEFT JOIN vtysp.kapsamli_kupon_kararlari kd
      ON kd.kural_id=kk.kural_id AND kd.musteri_id=p_musteri
    WHERE p_musteri <> '' AND NOT kk.surekli AND kk.aktif
      AND (
          kd.karar='kabul'
          OR (
              (kk.gecerlilik_bitisi IS NULL OR kk.gecerlilik_bitisi > now())
              AND (
                  (kk.hedef_turu='kisi' AND kk.musteri_id=p_musteri)
                  OR (kk.hedef_turu='kume' AND kk.cluster_id=vtysp.musteri_kumesi(p_musteri))
              )
          )
      )
$$;

COMMIT;
