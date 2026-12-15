-- psql -v teklif_id=... -f sql/b07_kontrol.sql
\set ON_ERROR_STOP on
SELECT t.teklif_id, r.musteri_id, r.kupon_id, t.karar, t.karar_zamani,
       (SELECT count(*) FROM demo.atamalar a WHERE a.teklif_id=t.teklif_id) AS atama_sayisi,
       (SELECT count(*) FROM demo.oduller o WHERE o.teklif_id=t.teklif_id) AS odul_sayisi,
       (SELECT coalesce(sum(o.puan),0) FROM demo.oduller o WHERE o.teklif_id=t.teklif_id) AS puan
FROM demo.teklifler t
JOIN demo.skorlar s USING (skor_id)
JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
WHERE t.teklif_id = :'teklif_id';
