-- psql -v veri_alani=vtysp -v parti_id=b04-v1-42-21 -f sql/raporlar/parti_ozeti.sql
\set ON_ERROR_STOP on
SELECT :'veri_alani' IN ('vtysp','kaynak') AS alan_gecerli \gset
\if :alan_gecerli
SELECT :'veri_alani' AS veri_alani, p.parti_id, p.kaynak, p.tohum, p.uretici_surumu,
       r.musteri_id, r.urun_id, r.kupon_id, s.tur AS skor_turu, s.skor
FROM :"veri_alani".veri_partileri p
JOIN :"veri_alani".parti_satirlari r USING (parti_id)
LEFT JOIN :"veri_alani".skorlar s USING (parti_id, satir_anahtari)
WHERE p.parti_id = :'parti_id'
ORDER BY r.satir_anahtari;
\else
\echo 'Veri alanı vtysp veya kaynak olmalı.'
\endif
