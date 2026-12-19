\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = vtysp;
INSERT INTO kullanicilar (musteri_id) VALUES ('b02-musteri');
INSERT INTO urunler (urun_id, ad) VALUES ('b02-urun','Örnek kahve seti');
INSERT INTO kampanyalar (kampanya_id, para_birimi, aktif, butce, odul_puani)
VALUES ('b02-standart','TRY',true,1000,NULL), ('b02-puan','TRY',true,1000,10);
INSERT INTO kombinasyonlar VALUES
    ('b02-a','b02-standart',30,300),
    ('b02-b','b02-puan',30,250),
    ('b02-c','b02-standart',30,200);
INSERT INTO kuponlar (kupon_id, kombinasyon_id, atanabilir)
SELECT 'kupon-' || kombinasyon_id, kombinasyon_id, true
FROM kombinasyonlar WHERE kombinasyon_id IN ('b02-a','b02-b','b02-c');
INSERT INTO urun_kombinasyonlari VALUES
    ('b02-urun','b02-a'), ('b02-urun','b02-b'), ('b02-urun','b02-c');
COMMIT;
