\set ON_ERROR_STOP on
SELECT :'veri_alani' IN ('vtysp','kaynak') AS gecerli \gset
\if :gecerli
SELECT :'veri_alani' AS veri_alani, p.parti_id, p.kaynak, k.kosu_id, k.baslangic, k.bitis,
       k.durum, k.satir_sayisi, k.aktarilan, k.hata_ozeti,
       (SELECT count(*) FROM :"veri_alani".parti_satirlari r WHERE r.parti_id=p.parti_id) AS kalici_satir,
       (SELECT count(*) FROM :"veri_alani".skorlar s WHERE s.parti_id=p.parti_id) AS skor_sayisi,
       (SELECT count(*) FROM :"veri_alani".teklifler t
        JOIN :"veri_alani".skorlar s USING (skor_id) WHERE s.parti_id=p.parti_id) AS teklif_sayisi,
       h.satir_anahtari, h.alan, h.kod, h.mesaj
FROM :"veri_alani".veri_partileri p
JOIN :"veri_alani".autokdd_kosulari k USING (parti_id)
LEFT JOIN :"veri_alani".hatalar h USING (kosu_id)
WHERE p.parti_id=:'parti_id'
ORDER BY k.baslangic, k.kosu_id, h.hata_id;
\else
\echo 'Geçersiz veri alanı'
\endif
