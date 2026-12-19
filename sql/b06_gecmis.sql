-- Yalnızca istenen teklif zincirinin kararları.
WITH ilk AS (
    SELECT coalesce(onceki_teklif_id, teklif_id) AS id
    FROM vtysp.teklifler WHERE teklif_id = %s
)
SELECT t.teklif_id, t.sira, t.karar, t.teklif_zamani, t.karar_zamani,
       t.yeni_teklif_istek_zamani IS NOT NULL AS yeni_istek,
       t.secim_gerekcesi, r.kupon_id, r.kosu_id, r.parti_id,
       r.musteri_id, r.urun_id, u.ad AS urun_adi, s.skor, s.tur,
       s.skor_kaynagi, s.model_kosu_id, r.kombinasyon_id, r.kaynak_oturum_id,
       k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi,
       x.teklif_id IS NOT NULL AS atandi, o.puan
FROM ilk JOIN vtysp.teklifler t ON t.teklif_id=ilk.id OR t.onceki_teklif_id=ilk.id
JOIN vtysp.skorlar s USING (skor_id)
JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
JOIN vtysp.urunler u USING (urun_id)
JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
JOIN vtysp.kampanyalar c USING (kampanya_id)
LEFT JOIN vtysp.atamalar x USING (teklif_id)
LEFT JOIN vtysp.oduller o USING (teklif_id)
ORDER BY t.sira
