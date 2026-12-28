\set ON_ERROR_STOP on
BEGIN;

-- Gerçek kabul olaylarını mevcut üç kaynaktan okur. Küme ve kural kabullerinin
-- oluşturduğu kişisel teklifleri tekrar saymaz.
CREATE OR REPLACE VIEW vtysp.kupon_kabul_gecmisi AS
SELECT 'kisi'::text AS hedef_turu, NULL::smallint AS cluster_id,
       r.musteri_id, r.kupon_id, u.kategori_adi, r.karar_zamani
FROM vtysp.kisisel_kupon_kayitlari r
JOIN vtysp.urunler u USING (urun_id)
WHERE r.karar='kabul'
  AND NOT EXISTS (SELECT FROM vtysp.kume_teklif_kararlari d WHERE d.teklif_id=r.teklif_id)
  AND NOT EXISTS (SELECT FROM vtysp.kapsamli_kupon_kararlari d WHERE d.teklif_id=r.teklif_id)
UNION ALL
SELECT 'kume', t.cluster_id, d.musteri_id, t.kupon_id, u.kategori_adi, d.karar_zamani
FROM vtysp.kume_teklif_kararlari d
JOIN vtysp.kume_teklifleri t ON t.teklif_id=d.kume_teklif_id
JOIN vtysp.urunler u USING (urun_id)
WHERE d.karar='kabul'
UNION ALL
SELECT k.hedef_turu, k.cluster_id, d.musteri_id, k.kupon_id,
       coalesce(k.kategori_adi, u.kategori_adi), d.karar_zamani
FROM vtysp.kapsamli_kupon_kararlari d
JOIN vtysp.kapsamli_kuponlar k USING (kural_id)
LEFT JOIN vtysp.urunler u USING (urun_id)
WHERE d.karar='kabul';

COMMIT;
