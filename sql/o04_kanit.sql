-- O04 test verisini oku. Teklif oluşmayan ürünler de görünür.
WITH aday AS (
    SELECT r.parti_id, r.urun_id, count(*) AS aday, count(s.skor_id) AS skorlu
    FROM vtysp.parti_satirlari r
    LEFT JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
    WHERE r.parti_id LIKE 'o04-%' OR r.parti_id IN ('b07-puan','b07-standart','b07-rollback')
    GROUP BY r.parti_id, r.urun_id
), karar AS (
    SELECT r.parti_id, r.urun_id, t.sira, r.kupon_id, t.karar,
           t.yeni_teklif_istek_zamani IS NOT NULL AS yeni_istek,
           (SELECT count(*) FROM vtysp.atamalar a WHERE a.teklif_id=t.teklif_id) AS atama,
           (SELECT count(*) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id) AS odul,
           (SELECT sum(puan) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id) AS puan
    FROM vtysp.teklifler t
    JOIN vtysp.skorlar s USING (skor_id)
    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
)
SELECT parti_id, urun_id, aday, skorlu, sira, kupon_id, karar, yeni_istek,
       coalesce(atama,0) AS atama, coalesce(odul,0) AS odul, coalesce(puan,0) AS puan
FROM aday LEFT JOIN karar USING (parti_id, urun_id)
ORDER BY parti_id COLLATE "C", urun_id COLLATE "C", sira;
