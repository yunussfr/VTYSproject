-- Use the exact source coupon, campaign and conditions. Keep nonrepresentative scores
-- for audit, while the shared offer query filters coupons that cannot be assigned.
WITH eslesmeler AS MATERIALIZED (
    SELECT 'dmbgn-arsiv-' || %(run)s || '-' || m.kaynak_kullanici_id AS parti_id,
           m.musteri_id, e.satir->>0 AS oturum, (e.satir->>6)::bigint AS kaynak_kesimi,
           (e.satir->>7)::numeric AS skor, q.kupon_id, k.kombinasyon_id, u.urun_id
    FROM jsonb_array_elements(%(scores)s) AS e(satir)
    JOIN vtysp.kullanicilar m ON m.kaynak='dmbgn' AND m.kaynak_kullanici_id=e.satir->>1
    JOIN vtysp.kuponlar q ON q.kaynak_kupon_id=e.satir->>2
    JOIN vtysp.kombinasyonlar k ON k.kombinasyon_id=q.kombinasyon_id
                             AND k.indirim_tutari=(e.satir->>4)::numeric
                             AND k.minimum_sepet_tutari=(e.satir->>5)::numeric
    JOIN vtysp.kampanyalar c ON c.kampanya_id=k.kampanya_id AND c.kaynak_kampanya_id=e.satir->>3
    JOIN vtysp.urun_kombinasyonlari u ON u.kombinasyon_id=k.kombinasyon_id
        AND u.urun_id='demo-urun-001' AND u.esleme_kaynagi='dmbgn_demo'
), gruplar AS (
    SELECT parti_id, count(*) AS satir_sayisi,
           encode(sha256(convert_to(jsonb_build_array(%(source)s::text, %(scored_at)s::text,
               %(cutoff)s::text, jsonb_agg(to_jsonb(e) ORDER BY oturum))::text,'UTF8')), 'hex') AS ozet
    FROM eslesmeler e GROUP BY parti_id
), partiler AS (
    INSERT INTO vtysp.veri_partileri
        (parti_id, sozlesme_surumu, kaynak, icerik_sha256, olusturma_zamani, teklif_kesimi)
    SELECT parti_id, 1, 'dmbgn', ozet, %(created)s::timestamptz, %(cutoff)s::timestamptz FROM gruplar
    ON CONFLICT (parti_id) DO NOTHING RETURNING parti_id
), kosular AS (
    INSERT INTO vtysp.autokdd_kosulari (kosu_id, parti_id, durum, bitis, satir_sayisi, aktarilan)
    SELECT p.parti_id, p.parti_id, 'basarili', now(), g.satir_sayisi, g.satir_sayisi
    FROM partiler p JOIN gruplar g USING (parti_id)
    RETURNING parti_id, kosu_id
), satirlar AS (
    INSERT INTO vtysp.parti_satirlari
        (parti_id, satir_anahtari, kosu_id, musteri_id, urun_id, kombinasyon_id, kupon_id,
         gecerlilik_baslangici, gecerlilik_bitisi, kaynak_oturum_id)
    SELECT e.parti_id, e.oturum, a.kosu_id, e.musteri_id, e.urun_id, e.kombinasyon_id, e.kupon_id,
           %(starts)s::timestamptz, %(ends)s::timestamptz, e.oturum
    FROM eslesmeler e JOIN kosular a USING (parti_id)
    RETURNING parti_id, satir_anahtari
), skorlar AS (
    INSERT INTO vtysp.skorlar
        (skor_id, parti_id, satir_anahtari, skor, tur, skor_hedefi, skor_kaynagi,
         model_kosu_id, skor_zamani, kaynak_toplama_sirasi)
    SELECT s.parti_id || '-' || s.satir_anahtari, s.parti_id, s.satir_anahtari, e.skor,
           'hazir_dmbgn', 'voucher_redeemed_if_collected', %(source)s, %(run)s,
           %(scored_at)s::timestamptz, e.kaynak_kesimi
    FROM satirlar s JOIN eslesmeler e ON e.parti_id=s.parti_id AND e.oturum=s.satir_anahtari
    RETURNING skor_id
)
SELECT (SELECT count(*) FROM eslesmeler), (SELECT count(*) FROM skorlar),
       (SELECT count(*) FROM gruplar g JOIN vtysp.veri_partileri p USING (parti_id)
        WHERE p.icerik_sha256 <> g.ozet);
