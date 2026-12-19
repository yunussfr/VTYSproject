\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = vtysp;

DO $$
BEGIN
    IF (SELECT count(*) FROM kampanyalar) <> 4
       OR (SELECT count(*) FROM kombinasyonlar) <> 87
       OR (SELECT count(*) FROM kuponlar) <> 183
       OR (SELECT count(*) FROM urun_kombinasyonlari) <> 2
       OR (SELECT count(*) FROM kuponlar WHERE atanabilir) <> 2
       OR EXISTS (SELECT FROM information_schema.tables
                  WHERE table_schema = 'kaynak' AND table_name = 'kuponlar') THEN
        RAISE EXCEPTION 'Demo verisi veya şema ayrımı hatalı';
    END IF;
END $$;

INSERT INTO veri_partileri VALUES ('test',1,'elle',repeat('a',64),now());
INSERT INTO autokdd_kosulari (kosu_id,parti_id,durum,satir_sayisi,aktarilan)
VALUES ('k1','test','basarili',2,2), ('k2','test','basarili',2,0);
INSERT INTO parti_satirlari
SELECT 'test', kupon_id, 'k1', 'demo-musteri-001', urun_id, kombinasyon_id,
       kupon_id, now(), now()+interval '1 day', NULL
FROM kuponlar JOIN urun_kombinasyonlari USING (kombinasyon_id)
WHERE atanabilir;
INSERT INTO skorlar VALUES ('s1','test','demo-kupon-344',0.6,'temsili',
    'voucher_redeemed_if_collected','test','model1',now());
INSERT INTO teklifler VALUES ('t1','s1',NULL,1,now(),'test','kabul',now());
INSERT INTO atamalar VALUES ('t1',now());
INSERT INTO oduller VALUES ('t1',10,now());

DO $$
BEGIN
    IF (SELECT count(*) FROM parti_satirlari WHERE parti_id='test') <> 2 THEN
        RAISE EXCEPTION 'İki örnek satır bekleniyor';
    END IF;
    BEGIN
        INSERT INTO urun_kombinasyonlari SELECT * FROM urun_kombinasyonlari LIMIT 1;
        RAISE EXCEPTION 'Yinelenen ürün bağı kabul edildi';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO veri_partileri SELECT * FROM veri_partileri WHERE parti_id='test';
        RAISE EXCEPTION 'Yinelenen parti kabul edildi';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO parti_satirlari VALUES ('test','demo-kupon-344','k2','demo-musteri-001',
            'demo-urun-001','demo-c1-70-799','demo-kupon-344',now(),now()+interval '1 day');
        RAISE EXCEPTION 'İkinci koşu satırı çoğalttı';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        UPDATE parti_satirlari SET kupon_id='demo-kupon-319'
        WHERE parti_id='test' AND satir_anahtari='demo-kupon-344';
        RAISE EXCEPTION 'Yanlış kupon eşleşmesi kabul edildi';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE parti_satirlari SET urun_id='yok' WHERE parti_id='test';
        RAISE EXCEPTION 'Geçersiz ürün kabul edildi';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE skorlar SET skor='NaN' WHERE skor_id='s1';
        RAISE EXCEPTION 'Geçersiz skor kabul edildi';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        INSERT INTO atamalar VALUES ('t1',now());
        RAISE EXCEPTION 'Çift atama';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO oduller VALUES ('t1',10,now());
        RAISE EXCEPTION 'Çift ödül';
    EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
ROLLBACK;
