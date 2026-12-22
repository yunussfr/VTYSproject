-- Müşteri seçilirse küme satırında yalnız o müşterinin kararı gösterilir.
WITH yayinlar AS (
    SELECT 'kisi' AS kapsam, coalesce(r.teklif_id,r.skor_id)::text AS kayit_id,
           r.musteri_id, r.urun_id, r.kupon_id, r.gecerlilik_baslangici, r.gecerlilik_bitisi,
           r.yayin_zamani, r.karar, r.karar_zamani, r.teklif_id, NULL::smallint AS cluster_id,
           CASE WHEN r.tur IN ('sabit_dmbgn','hazir_dmbgn') THEN 'Model'
                WHEN pt.baglanti_musteri_id IS NOT NULL THEN 'Bağlantı üzerinden'
                WHEN r.puan_kaynagi='vitrin' THEN 'Vitrin' ELSE 'Doğrudan' END AS kaynak,
           CASE WHEN r.tur IN ('sabit_dmbgn','hazir_dmbgn') THEN r.skor::float END AS skor
    FROM vtysp.kisisel_kupon_kayitlari r
    JOIN vtysp.skorlar sc USING (skor_id)
    LEFT JOIN vtysp.puan_teklifleri pt ON pt.parti_id=sc.parti_id
    WHERE (%(musteri)s='' OR r.musteri_id=%(musteri)s) AND %(kapsam)s<>'kume'
    UNION ALL
    SELECT 'kume', t.teklif_id::text, NULL, t.urun_id, t.kupon_id,
           t.gecerlilik_baslangici, t.gecerlilik_bitisi, t.karar_zamani,
           d.karar, d.karar_zamani, d.teklif_id, t.cluster_id,
           CASE WHEN t.skorlanan_kisi_sayisi>0 THEN 'Küme ortalaması'
                WHEN t.referans_musteri_id IS NOT NULL THEN 'Üye üzerinden' ELSE 'Doğrudan' END,
           CASE WHEN t.skorlanan_kisi_sayisi>0 THEN t.ortalama_skor::float END
    FROM vtysp.kume_teklifleri t
    LEFT JOIN vtysp.kume_teklif_kararlari d
      ON d.kume_teklif_id=t.teklif_id AND d.musteri_id=%(musteri)s
    WHERE t.karar='kabul' AND %(kapsam)s<>'kisi'
      AND (%(musteri)s='' OR t.cluster_id=%(kume)s)
), son AS (
    SELECT * FROM yayinlar ORDER BY yayin_zamani DESC,kayit_id DESC LIMIT 100
)
SELECT s.*, u.ad AS urun_adi, m.segment_adi AS kume_adi, p.ad_soyad,
       k.kampanya_id,k.indirim_tutari::text,k.minimum_sepet_tutari::text,c.para_birimi,
       CASE WHEN EXISTS (SELECT FROM vtysp.vitrin_olaylari o
                         WHERE o.teklif_id=s.teklif_id AND o.olay_turu='siparis_ver') THEN 'Kullanıldı'
            WHEN s.gecerlilik_bitisi<=now() THEN 'Süresi doldu'
            WHEN NOT q.atanabilir OR NOT c.aktif OR c.butce<k.indirim_tutari THEN 'Pasif'
            WHEN s.gecerlilik_baslangici>now() THEN 'Planlandı'
            ELSE 'Aktif' END AS durum,
       d.onay, d.ret
FROM son s
JOIN vtysp.urunler u USING (urun_id)
JOIN vtysp.kuponlar q USING (kupon_id)
JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
JOIN vtysp.kampanyalar c USING (kampanya_id)
LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
LEFT JOIN vtysp.musteri_kumeleri m USING (cluster_id)
LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE karar='kabul') AS onay, count(*) FILTER (WHERE karar='ret') AS ret
    FROM vtysp.kume_teklif_kararlari WHERE kume_teklif_id=CASE WHEN s.kapsam='kume' THEN s.kayit_id::uuid END
) d ON %(musteri)s=''
ORDER BY s.yayin_zamani DESC,s.kayit_id DESC
