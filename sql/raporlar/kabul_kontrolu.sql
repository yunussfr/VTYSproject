-- psql -v teklif_id=... -f sql/raporlar/kabul_kontrolu.sql
\set ON_ERROR_STOP on
SELECT t.teklif_id, r.musteri_id, r.kupon_id, t.karar, t.karar_zamani,
       (SELECT count(*) FROM vtysp.atamalar a WHERE a.teklif_id=t.teklif_id) AS atama_sayisi,
       (SELECT count(*) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id) AS odul_sayisi,
       (SELECT coalesce(sum(o.puan),0) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id) AS puan
FROM vtysp.teklifler t
JOIN vtysp.skorlar s USING (skor_id)
JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
WHERE t.teklif_id = :'teklif_id';
