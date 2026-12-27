-- Müşteri seçilirse küme ve kapsamlı kural satırlarında yalnız o müşterinin kararı gösterilir.
WITH yayinlar AS (
    SELECT 'kisi' AS kapsam, coalesce(r.teklif_id,r.skor_id)::text AS kayit_id,
           r.musteri_id, r.urun_id, r.kupon_id, r.gecerlilik_baslangici, r.gecerlilik_bitisi,
           r.yayin_zamani, r.karar, r.karar_zamani, r.teklif_id, NULL::smallint AS cluster_id,
           CASE WHEN r.tur IN ('sabit_dmbgn','hazir_dmbgn') THEN 'Model'
                WHEN pt.baglanti_musteri_id IS NOT NULL THEN 'Bağlantı üzerinden'
                WHEN r.puan_kaynagi='vitrin' THEN 'Vitrin' ELSE 'Doğrudan' END AS kaynak,
           CASE WHEN r.tur IN ('sabit_dmbgn','hazir_dmbgn') THEN r.skor::float END AS skor,
           'urun'::text AS urun_kapsami, NULL::text AS kategori_adi, false AS surekli,
           true AS kural_aktif, NULL::integer AS puan_bedeli, 'kisi'::text AS hedef_turu
    FROM vtysp.kisisel_kupon_kayitlari r
    JOIN vtysp.skorlar sc USING (skor_id)
    LEFT JOIN vtysp.puan_teklifleri pt ON pt.parti_id=sc.parti_id
    WHERE (%(musteri)s='' OR r.musteri_id=%(musteri)s) AND %(kapsam)s NOT IN ('kume', 'kural')
    UNION ALL
    SELECT 'kume', t.teklif_id::text, NULL, t.urun_id, t.kupon_id,
           t.gecerlilik_baslangici, t.gecerlilik_bitisi, t.karar_zamani,
           d.karar, d.karar_zamani, d.teklif_id, t.cluster_id,
           CASE WHEN t.skorlanan_kisi_sayisi>0 THEN 'Küme ortalaması'
                WHEN t.referans_musteri_id IS NOT NULL THEN 'Üye üzerinden' ELSE 'Doğrudan' END,
           CASE WHEN t.skorlanan_kisi_sayisi>0 THEN t.ortalama_skor::float END,
           'urun'::text, NULL::text, false, true, NULL::integer, 'kume'::text
    FROM vtysp.kume_teklifleri t
    LEFT JOIN vtysp.kume_teklif_kararlari d
      ON d.kume_teklif_id=t.teklif_id AND d.musteri_id=%(musteri)s
    WHERE t.karar='kabul' AND %(kapsam)s NOT IN ('kisi', 'kural')
      AND (%(musteri)s='' OR t.cluster_id=%(kume)s)
    UNION ALL
    SELECT 'kural', kk.kural_id::text, kk.musteri_id, kk.urun_id, kk.kupon_id,
           kk.gecerlilik_baslangici, kk.gecerlilik_bitisi, kk.olusturma_zamani,
           kd.karar, kd.karar_zamani, kd.teklif_id, kk.cluster_id,
           CASE WHEN kk.surekli AND kk.urun_kapsami='kategori' THEN 'Sürekli · Kategori'
                WHEN kk.surekli AND kk.urun_kapsami='tum_urunler' THEN 'Sürekli · Genel'
                WHEN kk.surekli THEN 'Sürekli'
                 WHEN kk.urun_kapsami='kategori' THEN 'Kategori'
                 WHEN kk.urun_kapsami='urun' THEN 'Ürün'
                ELSE 'Genel' END,
           NULL::float,
           kk.urun_kapsami, kk.kategori_adi, kk.surekli, kk.aktif, kk.puan_bedeli, kk.hedef_turu
    FROM vtysp.kapsamli_kuponlar kk
    LEFT JOIN LATERAL (
        SELECT karar, karar_zamani, teklif_id
        FROM vtysp.kapsamli_kupon_kararlari
        WHERE kural_id = kk.kural_id AND musteri_id = %(musteri)s
        ORDER BY karar_zamani DESC, karar_id DESC LIMIT 1
    ) kd ON %(musteri)s <> ''
    WHERE %(kapsam)s <> 'kisi'
      AND (%(kapsam)s <> 'kume' OR kk.hedef_turu = 'kume')
      AND (
          %(musteri)s = ''
          OR kk.hedef_turu = 'herkes'
          OR (kk.hedef_turu = 'kisi' AND kk.musteri_id = %(musteri)s)
          OR (kk.hedef_turu = 'kume' AND kk.cluster_id = %(kume)s)
      )
), son AS (
    SELECT * FROM yayinlar ORDER BY yayin_zamani DESC,kayit_id DESC LIMIT 100
)
SELECT s.*,
       coalesce(u.ad, CASE WHEN s.urun_kapsami='kategori' THEN s.kategori_adi || ' kategorisi'
                           ELSE 'Tüm ürünler' END) AS urun_adi,
       m.segment_adi AS kume_adi, p.ad_soyad,
       k.kampanya_id,k.indirim_tutari::text,k.minimum_sepet_tutari::text,c.para_birimi,
       CASE WHEN NOT s.kural_aktif THEN 'Pasif'
            WHEN s.kapsam <> 'kural' AND EXISTS (SELECT FROM vtysp.vitrin_olaylari o
                          WHERE o.teklif_id=s.teklif_id AND o.olay_turu='siparis_ver') THEN 'Kullanıldı'
            WHEN s.gecerlilik_bitisi IS NOT NULL AND s.gecerlilik_bitisi<=now() THEN 'Süresi doldu'
            WHEN NOT q.atanabilir OR NOT c.aktif OR c.butce<k.indirim_tutari THEN 'Pasif'
            WHEN s.gecerlilik_baslangici>now() THEN 'Planlandı'
            WHEN s.surekli THEN 'Sürekli aktif'
            ELSE 'Aktif' END AS durum,
       coalesce(d.onay, dk.onay) AS onay,
       coalesce(d.ret, dk.ret) AS ret
FROM son s
LEFT JOIN vtysp.urunler u USING (urun_id)
JOIN vtysp.kuponlar q USING (kupon_id)
JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
JOIN vtysp.kampanyalar c USING (kampanya_id)
LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
LEFT JOIN vtysp.musteri_kumeleri m USING (cluster_id)
LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE karar='kabul') AS onay, count(*) FILTER (WHERE karar='ret') AS ret
    FROM vtysp.kume_teklif_kararlari WHERE kume_teklif_id=CASE WHEN s.kapsam='kume' THEN s.kayit_id::uuid END
) d ON %(musteri)s='' AND s.kapsam='kume'
LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE karar='kabul') AS onay, count(*) FILTER (WHERE karar='ret') AS ret
    FROM vtysp.kapsamli_kupon_kararlari WHERE kural_id=CASE WHEN s.kapsam='kural' THEN s.kayit_id::uuid END
) dk ON %(musteri)s='' AND s.kapsam='kural'
ORDER BY s.yayin_zamani DESC,s.kayit_id DESC
