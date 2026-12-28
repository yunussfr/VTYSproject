WITH kabuller AS (
    SELECT *
    FROM vtysp.kupon_kabul_gecmisi
    WHERE (%(musteri)s='' OR musteri_id=%(musteri)s)
      AND (%(hedef)s='' OR hedef_turu=%(hedef)s)
      AND (%(kume)s::smallint IS NULL OR cluster_id=%(kume)s)
      AND (%(kategori)s='' OR kategori_adi=%(kategori)s)
), ozet AS (
    SELECT kupon_id, count(*) AS kabul_sayisi, count(DISTINCT musteri_id) AS kisi_sayisi,
           max(karar_zamani) AS son_kabul_zamani
    FROM kabuller
    GROUP BY kupon_id
), son_kabul AS (
    SELECT DISTINCT ON (kupon_id) kupon_id, musteri_id, kategori_adi
    FROM kabuller
    ORDER BY kupon_id, karar_zamani DESC NULLS LAST, musteri_id, kategori_adi
)
SELECT o.*, s.kategori_adi, coalesce(p.ad_soyad, s.musteri_id::text) AS son_kabul_eden,
       k.kampanya_id, k.indirim_tutari::text, k.minimum_sepet_tutari::text, c.para_birimi
FROM ozet o
JOIN son_kabul s USING (kupon_id)
JOIN vtysp.kuponlar q USING (kupon_id)
JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
JOIN vtysp.kampanyalar c USING (kampanya_id)
LEFT JOIN vtysp.musteri_profilleri p ON p.musteri_id=s.musteri_id
ORDER BY CASE WHEN %(sirala)s='kisi' THEN o.kisi_sayisi END DESC,
         CASE WHEN %(sirala)s='kabul' THEN o.kabul_sayisi END DESC,
         o.son_kabul_zamani DESC NULLS LAST, o.kupon_id
LIMIT 100
