-- Teklif, müşteri ve katalog kilitleri alındıktan sonra çalışır.
WITH kabul AS (
    UPDATE vtysp.teklifler
    SET karar = 'kabul', karar_zamani = teklif_zamani
    WHERE teklif_id = %(teklif_id)s AND karar IS NULL
    RETURNING teklif_id, karar_zamani
), atama AS (
    INSERT INTO vtysp.atamalar (teklif_id, atama_zamani)
    SELECT teklif_id, karar_zamani FROM kabul
    RETURNING teklif_id, atama_zamani
), odul AS (
    INSERT INTO vtysp.oduller (teklif_id, puan, hareket_zamani)
    SELECT teklif_id, %(puan)s::integer, atama_zamani
    FROM atama WHERE %(puan)s::integer IS NOT NULL
    RETURNING teklif_id
)
SELECT (SELECT count(*) FROM atama) AS atama_sayisi,
       (SELECT count(*) FROM odul) AS odul_sayisi;
