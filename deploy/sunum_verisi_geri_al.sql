-- deploy/sunum_verisi_ekle.sql ile eklenen örnek davranışları siler; sunum sırasında yapılan gerçek
-- vitrin hareketleri, siparişler ve kuponlar kalır.
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE s_olay ON COMMIT DROP AS
SELECT olay_id, musteri_id, urun_id FROM vtysp.vitrin_olaylari WHERE oturum_id::text LIKE '5e5e5e5e-%';
CREATE TEMP TABLE s_cift ON COMMIT DROP AS SELECT DISTINCT musteri_id, urun_id FROM s_olay;

DELETE FROM vtysp.puan_hareketleri WHERE oturum_id::text LIKE '5e5e5e5e-%';
DELETE FROM vtysp.vitrin_olaylari WHERE olay_id IN (SELECT olay_id FROM s_olay);

-- Aynı ürüne sunumda gerçekten dokunulduysa sepet ve ilgi kaydı korunur.
DELETE FROM vtysp.vitrin_sepeti c USING s_cift s
WHERE c.musteri_id = s.musteri_id AND c.urun_id = s.urun_id
  AND NOT EXISTS (SELECT 1 FROM vtysp.vitrin_olaylari v
                  WHERE v.musteri_id = s.musteri_id AND v.urun_id = s.urun_id AND v.olay_turu = 'sepete_ekle');
DELETE FROM vtysp.urun_ilgisi i USING s_cift s
WHERE i.musteri_id = s.musteri_id AND i.urun_id = s.urun_id
  AND NOT EXISTS (SELECT 1 FROM vtysp.vitrin_olaylari v WHERE v.musteri_id = s.musteri_id AND v.urun_id = s.urun_id);

-- Örnek kayıt yüzünden puan almamış gerçek hareketlerin puanını yaz (ürün başına bir kez).
SELECT count(vtysp.puan_yaz(v.musteri_id, v.olay_turu, 'urun:' || v.urun_id, v.olay_id, v.urun_id, v.oturum_id,
                            CASE WHEN v.yuklendi THEN 'yukleme' ELSE 'vitrin' END)) AS korunan_gercek_hareket
FROM vtysp.vitrin_olaylari v JOIN s_cift s USING (musteri_id, urun_id)
WHERE v.olay_turu IN ('urun_goruntuleme', 'sepete_ekle');

DELETE FROM vtysp.vitrin_oturumlari WHERE oturum_id::text LIKE '5e5e5e5e-%';
SELECT count(DISTINCT musteri_id) AS temizlenen_musteri, count(*) AS silinen_olay FROM s_olay;
COMMIT;
