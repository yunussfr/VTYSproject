\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = vtysp;
\set gecmis `cat examples/ornek_parti/gecmis.json`
\set gecerli `cat examples/ornek_parti/gecerli.json`
\set hatali `cat examples/ornek_parti/hatali.json`
CREATE TEMP TABLE girdiler AS
SELECT p->>'parti_id' AS parti, (p->>'teklif_kesimi')::timestamptz AS kesim,
       s.*, (s.skor_bilgisi->>'skor')::numeric AS skor
FROM (VALUES (:'gecmis'::jsonb), (:'gecerli'::jsonb), (:'hatali'::jsonb)) AS veri(p)
CROSS JOIN LATERAL jsonb_to_recordset(p->'satirlar') AS s(
    satir_anahtari text, musteri_id text, urun_id text, kampanya_id text,
    kombinasyon_id text, kupon_id text, indirim_tutari numeric, minimum_sepet_tutari numeric,
    para_birimi text, gecerlilik_baslangici timestamptz, gecerlilik_bitisi timestamptz, skor_bilgisi jsonb);

CREATE TEMP VIEW uygun AS
SELECT g.*, k.odul_puani
FROM girdiler g
JOIN kullanicilar USING (musteri_id)
JOIN urun_kombinasyonlari USING (urun_id,kombinasyon_id)
JOIN kuponlar USING (kupon_id,kombinasyon_id)
JOIN kombinasyonlar USING (kombinasyon_id,kampanya_id,indirim_tutari,minimum_sepet_tutari)
JOIN kampanyalar k USING (kampanya_id,para_birimi)
WHERE atanabilir AND aktif AND butce >= g.indirim_tutari
  AND gecerlilik_baslangici <= kesim AND kesim < gecerlilik_bitisi
  AND skor_bilgisi->>'tur' = 'temsili' AND (skor_bilgisi->>'skor_zamani')::timestamptz <= kesim;

DO $$
DECLARE
    ilk record;
    alternatif text;
BEGIN
    IF (SELECT count(*) FROM uygun WHERE parti='b02-gecmis'
        AND gecerlilik_bitisi <= '2026-12-21 10:00+03') <> 2
       OR (SELECT count(*) FROM uygun WHERE parti='b02-gecerli') <> 5 THEN
        RAISE EXCEPTION 'Geçmiş veya geçerli parti katalogla uyuşmuyor';
    END IF;
    IF ARRAY(SELECT satir_anahtari FROM uygun WHERE parti='b02-hatali') <> ARRAY['a']
       OR NOT EXISTS (SELECT FROM girdiler g WHERE parti='b02-hatali' AND satir_anahtari='b'
         AND NOT EXISTS (SELECT FROM urun_kombinasyonlari u WHERE u.urun_id=g.urun_id
                         AND u.kombinasyon_id=g.kombinasyon_id)) THEN
        RAISE EXCEPTION 'Yalnız b satırında hatalı ürün bağı bekleniyor';
    END IF;
    FOR ilk IN SELECT DISTINCT ON (urun_id) * FROM uygun WHERE parti='b02-gecerli'
               ORDER BY urun_id, skor DESC LOOP
        SELECT satir_anahtari INTO alternatif FROM uygun
        WHERE parti=ilk.parti AND urun_id=ilk.urun_id AND musteri_id=ilk.musteri_id
          AND indirim_tutari >= ilk.indirim_tutari AND minimum_sepet_tutari <= ilk.minimum_sepet_tutari
          AND (indirim_tutari > ilk.indirim_tutari OR minimum_sepet_tutari < ilk.minimum_sepet_tutari)
        ORDER BY skor DESC LIMIT 1;
        IF ilk.urun_id='b02-urun' THEN
            IF ilk.satir_anahtari <> 'a' OR ilk.odul_puani IS NOT NULL
               OR alternatif IS DISTINCT FROM 'b' OR NOT EXISTS
               (SELECT FROM uygun WHERE parti=ilk.parti AND satir_anahtari='b' AND odul_puani=10) THEN
                RAISE EXCEPTION 'A → B veya ödül kuralı hatalı';
            END IF;
        ELSIF ilk.satir_anahtari <> 'c1-344' OR alternatif IS NOT NULL THEN
            RAISE EXCEPTION '344 reddinden sonra alternatif olmamalı';
        END IF;
    END LOOP;
END $$;
ROLLBACK;
