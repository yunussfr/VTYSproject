\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE vtysp.kume_teklifleri ADD COLUMN IF NOT EXISTS referans_musteri_id vtysp.kimlik
    REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE SET NULL;

-- Müşteri aynı kodu farklı ürünlerden de olsa yalnız bir kez kabul edebilir.
CREATE OR REPLACE VIEW vtysp.kisisel_kupon_kayitlari AS
SELECT r.musteri_id, r.urun_id, r.kupon_id, r.kombinasyon_id, r.gecerlilik_baslangici,
       r.gecerlilik_bitisi, s.skor_id, s.tur, s.skor, t.teklif_id, t.karar,
       t.karar_zamani, coalesce(t.teklif_zamani, p.olusturma_zamani) AS yayin_zamani,
       pt.kaynak AS puan_kaynagi
FROM vtysp.parti_satirlari r
JOIN vtysp.veri_partileri p USING (parti_id)
JOIN vtysp.autokdd_kosulari a USING (parti_id, kosu_id)
JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
LEFT JOIN vtysp.puan_teklifleri pt USING (parti_id)
LEFT JOIN vtysp.teklifler t USING (skor_id)
WHERE a.durum = 'basarili'
  AND ((p.kaynak = 'elle' AND p.girdi->>'sadece_tahmin' IS DISTINCT FROM 'true') OR t.teklif_id IS NOT NULL)
  AND s.skor_kaynagi <> 'kume_teklifi';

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
$$;

-- Tek seferlik başlangıç verisi. Sonraki açıklar hedef seçildiğinde tamamlanır.
SELECT NOT EXISTS (SELECT FROM vtysp.kampanyalar WHERE kampanya_id='genel-sepet') AS genel_eksik \gset
\if :genel_eksik
-- Ek seçenekler yalnız doğrudan tanım içindir. Kaynak oturum veya skor üretilmez.
INSERT INTO vtysp.kampanyalar(kampanya_id, para_birimi, aktif, butce)
VALUES ('genel-sepet', 'TRY', true, 10000) ON CONFLICT DO NOTHING;

INSERT INTO vtysp.kombinasyonlar(kombinasyon_id, kampanya_id, indirim_tutari, minimum_sepet_tutari)
VALUES ('genel-1','genel-sepet',5,25), ('genel-2','genel-sepet',10,60)
ON CONFLICT DO NOTHING;
INSERT INTO vtysp.kuponlar(kupon_id, kombinasyon_id, atanabilir)
VALUES ('genel-1','genel-1',true), ('genel-2','genel-2',true)
ON CONFLICT DO NOTHING;

-- İki farklı seçeneği zaten olan ürünlerin eşleşmelerini değiştirme.
WITH gecerli AS (
    SELECT k.kombinasyon_id, count(*) AS adet
    FROM vtysp.kuponlar q JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
    JOIN vtysp.kampanyalar c USING (kampanya_id)
    WHERE q.atanabilir AND c.aktif AND c.butce>=k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%'
    GROUP BY k.kombinasyon_id
), eksik AS (
    SELECT u.urun_id, coalesce(sum(g.adet),0) AS adet,
           bool_or(uk.kombinasyon_id='genel-1') AS ilk_var
    FROM vtysp.urunler u LEFT JOIN vtysp.urun_kombinasyonlari uk USING (urun_id)
    LEFT JOIN gecerli g USING (kombinasyon_id)
    GROUP BY u.urun_id HAVING coalesce(sum(g.adet),0)<2
)
INSERT INTO vtysp.urun_kombinasyonlari(urun_id,kombinasyon_id,esleme_kaynagi)
SELECT e.urun_id, q.kombinasyon_id, 'genel_sepet'
FROM eksik e CROSS JOIN vtysp.kuponlar q
WHERE q.kupon_id IN ('genel-1','genel-2') AND q.atanabilir
  AND (e.adet=0 OR q.kupon_id=CASE WHEN e.ilk_var THEN 'genel-2' ELSE 'genel-1' END)
ON CONFLICT DO NOTHING;

-- Kişisel geçmişi olmayanlar aynı kümede aynı engellere sahiptir.
-- 164 bin ürün ile tüm müşteri tablosunu çapraz birleştirmeden en kötü açığı bul.
WITH hedefler AS (
    SELECT musteri_id FROM vtysp.kisisel_kupon_kayitlari
    UNION SELECT musteri_id FROM vtysp.kume_teklif_kararlari
), engeller AS MATERIALIZED (
    SELECT DISTINCT ARRAY(SELECT kupon_id FROM vtysp.dolu_kuponlar(h.musteri_id) ORDER BY 1) AS kodlar
    FROM hedefler h
    UNION
    SELECT ARRAY(SELECT t.kupon_id::text FROM vtysp.kume_teklifleri t
                 WHERE t.cluster_id=m.cluster_id AND t.karar='kabul' AND t.gecerlilik_bitisi>now() ORDER BY 1)
    FROM vtysp.musteri_kumeleri m
), urunler AS (
    SELECT uk.urun_id, array_agg(q.kupon_id::text) AS kodlar
    FROM vtysp.urun_kombinasyonlari uk JOIN vtysp.kuponlar q USING(kombinasyon_id)
    JOIN vtysp.kombinasyonlar k USING(kombinasyon_id) JOIN vtysp.kampanyalar c USING(kampanya_id)
    WHERE q.atanabilir AND c.aktif AND c.butce>=k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%'
    GROUP BY uk.urun_id
)
INSERT INTO vtysp.urun_kombinasyonlari(urun_id,kombinasyon_id,esleme_kaynagi)
SELECT u.urun_id, y.kod, 'genel_sepet'
FROM urunler u
CROSS JOIN LATERAL (
    SELECT min(cardinality(ARRAY(SELECT unnest(u.kodlar) EXCEPT SELECT unnest(e.kodlar)))) AS kalan
    FROM engeller e WHERE cardinality(u.kodlar)<=cardinality(e.kodlar)+1 AND u.kodlar && e.kodlar
) a
CROSS JOIN LATERAL (
    SELECT q.kombinasyon_id AS kod FROM vtysp.kuponlar q
    WHERE q.kupon_id IN ('genel-1','genel-2') AND q.atanabilir AND q.kupon_id<>ALL(u.kodlar)
    ORDER BY q.kupon_id LIMIT greatest(0,2-a.kalan)
) y
WHERE a.kalan<2
ON CONFLICT DO NOTHING;
\endif
COMMIT;
