-- Uygun havuz. Arşivde aynı kuponun son geçerli kaynak kesimi kullanılır.
SELECT DISTINCT ON (r.parti_id, r.musteri_id, r.urun_id, r.kupon_id)
       r.parti_id, r.musteri_id, r.urun_id, r.kupon_id, r.kombinasyon_id, r.kosu_id, r.kaynak_oturum_id,
       k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi,
       r.gecerlilik_baslangici, r.gecerlilik_bitisi, s.skor_id, s.skor, s.tur, s.skor_kaynagi,
       s.model_kosu_id, s.kaynak_toplama_sirasi, p.teklif_kesimi
FROM demo.parti_satirlari r
JOIN demo.veri_partileri p USING (parti_id)
JOIN demo.autokdd_kosulari a USING (parti_id, kosu_id)
JOIN demo.urun_kombinasyonlari u USING (urun_id, kombinasyon_id)
JOIN demo.kuponlar q USING (kupon_id, kombinasyon_id)
JOIN demo.kombinasyonlar k USING (kombinasyon_id)
JOIN demo.kampanyalar c USING (kampanya_id)
JOIN demo.skorlar s USING (parti_id, satir_anahtari)
WHERE a.durum = 'basarili' AND c.aktif AND q.atanabilir
  AND c.butce >= k.indirim_tutari
  AND r.gecerlilik_baslangici <= p.teklif_kesimi
  AND p.teklif_kesimi < r.gecerlilik_bitisi
  AND s.skor_zamani <= p.teklif_kesimi
  AND (s.veri_kesimi IS NULL OR s.veri_kesimi <= p.teklif_kesimi)
  AND NOT EXISTS (
      SELECT 1 FROM demo.atamalar x
      JOIN demo.teklifler t USING (teklif_id)
      JOIN demo.skorlar xs USING (skor_id)
      JOIN demo.parti_satirlari xr USING (parti_id, satir_anahtari)
      WHERE xr.musteri_id = r.musteri_id AND xr.kupon_id = r.kupon_id
        AND (p.kaynak='elle' OR x.atama_zamani <= p.teklif_kesimi)
  )
ORDER BY r.parti_id, r.musteri_id, r.urun_id, r.kupon_id,
         s.kaynak_toplama_sirasi DESC NULLS LAST, s.skor_zamani DESC, r.satir_anahtari
