\set ON_ERROR_STOP on
\if :{?teklif_id}
\else
\set teklif_id ''
\endif
SELECT :'veri_alani' IN ('vtysp','kaynak') AS gecerli \gset
\if :gecerli
SELECT :'veri_alani' AS veri_alani, p.parti_id, p.kaynak, r.kosu_id, r.urun_id, r.kupon_id,
       r.kombinasyon_id, k.indirim_tutari, k.minimum_sepet_tutari, s.skor, s.tur,
       s.skor_kaynagi, s.model_kosu_id, t.teklif_id, t.onceki_teklif_id, t.sira,
       t.secim_gerekcesi, t.karar, t.yeni_teklif_istek_zamani,
       (SELECT count(*) FROM :"veri_alani".atamalar x WHERE x.teklif_id=t.teklif_id) AS atama,
       (SELECT count(*) FROM :"veri_alani".oduller o WHERE o.teklif_id=t.teklif_id) AS odul,
       (SELECT sum(puan) FROM :"veri_alani".oduller o WHERE o.teklif_id=t.teklif_id) AS puan
FROM :"veri_alani".veri_partileri p
JOIN :"veri_alani".parti_satirlari r USING (parti_id)
JOIN :"veri_alani".kombinasyonlar k USING (kombinasyon_id)
LEFT JOIN :"veri_alani".skorlar s USING (parti_id,satir_anahtari)
LEFT JOIN :"veri_alani".teklifler t USING (skor_id)
WHERE r.parti_id=:'parti_id' AND r.urun_id=:'urun_id'
  AND (:'teklif_id'='' OR t.teklif_id=:'teklif_id')
ORDER BY t.sira NULLS LAST, r.satir_anahtari;
\else
\echo 'Geçersiz veri alanı'
\endif
