-- Sunumda açılacak müşterilere örnek vitrin davranışı ekler (görüntüleme, beğeni, sepet, sipariş).
-- Veri uydurmadır; yalnız gösterim içindir. deploy/sunum_verisi_geri_al.sql ile tümü silinir.
--   Müşteriler: tanıtılan beş müşteri + panel listesinin ilk 100'ü + 3B haritadaki ilk 300 nokta.
--   b02-musteri dışarıda kalır: panelde "kaynak verisi olmayan müşteri" örneğidir.
--   İşaret: eklenen oturumların kimliği 5e5e5e5e- ile başlar; olaylar ve puanlar bu oturumlara bağlıdır.
-- Yeniden çalıştırılırsa aynı müşterilere ikinci kez eklemez. Profil istatistiklerine dokunmaz.
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE s_musteri ON COMMIT DROP AS
SELECT k.musteri_id, p.tercih_kategori, coalesce(p.alisveris_sikligi, 0) AS siparis_gecmisi
FROM vtysp.kullanicilar k
LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
WHERE (k.musteri_id IN ('dmbgn-6777', 'dmbgn-3912', 'dmbgn-11420', 'dmbgn-4875', 'demo-musteri-001')
       OR k.musteri_id IN (SELECT musteri_id FROM vtysp.kullanicilar ORDER BY musteri_id LIMIT 100)
       OR k.musteri_id IN (SELECT musteri_id FROM vtysp.musteri_uzay_koordinatlari
                           ORDER BY uniqueness_score DESC, musteri_id LIMIT 300))
  AND k.musteri_id <> 'b02-musteri'
  AND NOT EXISTS (SELECT 1 FROM vtysp.vitrin_oturumlari o
                  WHERE o.musteri_id = k.musteri_id AND o.oturum_id::text LIKE '5e5e5e5e-%');

-- Her ürün adından bir temsilci; kuponu olan ürün tercih edilir.
CREATE TEMP TABLE s_urun ON COMMIT DROP AS
SELECT DISTINCT ON (u.ad) u.urun_id, u.ad, u.kategori_adi, u.birim_fiyat
FROM vtysp.urunler u
WHERE u.kaynak = 'dmbgn' AND u.kategori_adi IS NOT NULL AND u.birim_fiyat BETWEEN 5 AND 200
ORDER BY u.ad, EXISTS (SELECT 1 FROM vtysp.urun_kombinasyonlari uk WHERE uk.urun_id = u.urun_id) DESC, u.urun_id;

-- Müşteri başına 10 yeni ürün (ilk 6'sı ilgilendiği kategoriden). Rastgelelik md5 ile sabittir.
CREATE TEMP TABLE s_secim ON COMMIT DROP AS
WITH aday AS (
    SELECT m.musteri_id, m.siparis_gecmisi, u.urun_id, u.birim_fiyat,
           u.kategori_adi IS NOT DISTINCT FROM m.tercih_kategori AS ilgili,
           md5(m.musteri_id || u.urun_id) AS karma
    FROM s_musteri m CROSS JOIN s_urun u
), sirali AS (
    SELECT *, row_number() OVER (PARTITION BY musteri_id, ilgili ORDER BY karma) AS n FROM aday
), secilen AS (
    SELECT *, row_number() OVER (PARTITION BY musteri_id ORDER BY (ilgili AND n <= 6) DESC, karma) AS sira
    FROM sirali
)
SELECT s.musteri_id, s.siparis_gecmisi, s.urun_id, s.birim_fiyat, s.sira::int,
       ('x' || substr(s.karma, 1, 6))::bit(24)::int AS r
FROM secilen s
WHERE s.sira <= 10
  AND NOT EXISTS (SELECT 1 FROM vtysp.urun_ilgisi i WHERE i.musteri_id = s.musteri_id AND i.urun_id = s.urun_id)
  AND NOT EXISTS (SELECT 1 FROM vtysp.vitrin_olaylari v WHERE v.musteri_id = s.musteri_id AND v.urun_id = s.urun_id)
  AND NOT EXISTS (SELECT 1 FROM vtysp.vitrin_sepeti c WHERE c.musteri_id = s.musteri_id AND c.urun_id = s.urun_id);

-- Ürünler son üç haftaya yayılan dört oturuma dağılır. asama: 1 yalnız baktı, 2 sepette, 3 sipariş etti.
CREATE TEMP TABLE s_plan ON COMMIT DROP AS
SELECT p.*, ('5e5e5e5e-' || substr(h, 1, 4) || '-4' || substr(h, 5, 3) || '-8' || substr(h, 8, 3) || '-'
             || substr(h, 11, 12))::uuid AS oturum_id,
       date_trunc('day', now()) - make_interval(days => gun) + make_interval(mins => dakika) AS oturum_basi
FROM (
    SELECT s.*, sira % 4 AS oturum_no,
           md5(musteri_id || '-sunum-' || sira % 4) AS h,
           2 + 5 * (sira % 4) + ('x' || substr(md5(musteri_id), 1, 2))::bit(8)::int % 4 AS gun,
           540 + ('x' || substr(md5(musteri_id || sira % 4), 1, 4))::bit(16)::int % 660 AS dakika,
           CASE WHEN sira IN (1, 5) OR r % 10 < 2 THEN CASE WHEN siparis_gecmisi >= 5 THEN 3 ELSE 2 END
                WHEN sira = 2 OR r % 10 < 5 THEN 2
                ELSE 1 END AS asama,
           1 + r % 3 AS adet
    FROM s_secim s
    WHERE sira <= 5 OR r % 4 > 0
) p;

INSERT INTO vtysp.vitrin_oturumlari (oturum_id, musteri_id, kaynak, baslangic, bitis, son_gecerlilik)
SELECT DISTINCT oturum_id, musteri_id, 'vitrin', oturum_basi, oturum_basi + interval '40 minutes',
       oturum_basi + interval '12 hours'
FROM s_plan;

-- Puanları ve ürün ilgisini vitrindeki gibi tetikleyiciler yazar.
INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu, olay_zamani, siparis_tutari, adet, oturum_id)
SELECT p.musteri_id, p.urun_id, e.tur, p.oturum_basi + make_interval(mins => p.sira * 3 + e.dk),
       CASE WHEN e.tur = 'siparis_ver' THEN round(p.birim_fiyat * p.adet, 2) END,
       CASE WHEN e.tur = 'siparis_ver' THEN p.adet ELSE 1 END, p.oturum_id
FROM s_plan p
JOIN (VALUES (1, 'urun_goruntuleme', 0), (2, 'sepete_ekle', 1), (3, 'siparis_ver', 2)) e(asama, tur, dk)
  ON e.asama <= p.asama
ORDER BY 4, 1;

INSERT INTO vtysp.vitrin_sepeti (musteri_id, urun_id, adet, guncelleme_zamani)
SELECT musteri_id, urun_id, 1, oturum_basi + make_interval(mins => sira * 3 + 1) FROM s_plan WHERE asama = 2;

UPDATE vtysp.urun_ilgisi i
SET ilk_goruntuleme = p.oturum_basi + make_interval(mins => p.sira * 3),
    begeni_zamani = CASE WHEN p.sira = 2 OR p.r % 5 = 0 THEN p.oturum_basi + make_interval(mins => p.sira * 3 + 1) END
FROM s_plan p WHERE i.musteri_id = p.musteri_id AND i.urun_id = p.urun_id;

-- Puan defterindeki kayıtlar da olay zamanını ve oturum işaretini taşısın.
UPDATE vtysp.puan_hareketleri h
SET oturum_id = p.oturum_id,
    olusturma_zamani = p.oturum_basi + make_interval(mins => p.sira * 3 +
        CASE h.kural_kodu WHEN 'urun_goruntuleme' THEN 0 WHEN 'siparis_ver' THEN 2 ELSE 1 END)
FROM s_plan p WHERE h.musteri_id = p.musteri_id AND h.urun_id = p.urun_id;

SELECT count(DISTINCT musteri_id) AS musteri, count(*) AS urun,
       count(*) FILTER (WHERE asama = 3) AS siparis, count(*) FILTER (WHERE asama = 2) AS sepette FROM s_plan;
COMMIT;
