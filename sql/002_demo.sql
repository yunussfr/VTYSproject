\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = vtysp;
CREATE TEMP TABLE aday (id text PRIMARY KEY, kampanya text, kod text, indirim tutar,
    sepet tutar, birim text, kayit integer, adet integer) ON COMMIT DROP;
CREATE TEMP TABLE kupon (id text PRIMARY KEY, kombinasyon text, kod text, kayit integer) ON COMMIT DROP;
\copy aday FROM 'examples/aday_havuzu/adaylar.csv' CSV HEADER
\copy kupon FROM 'examples/aday_havuzu/kuponlar.csv' CSV HEADER

INSERT INTO kampanyalar (kampanya_id, kaynak_kampanya_id, para_birimi, aktif, butce)
SELECT DISTINCT kampanya, kod, birim, true, 10000 FROM aday;
INSERT INTO kombinasyonlar SELECT id, kampanya, indirim, sepet FROM aday;
INSERT INTO kuponlar SELECT id, kombinasyon, kod, kod IN ('344','319') FROM kupon;
INSERT INTO kullanicilar VALUES ('demo-musteri-001','dmbgn','9990');
INSERT INTO urunler (urun_id, ad) VALUES ('demo-urun-001','Demo ürünü');
INSERT INTO urun_kombinasyonlari VALUES
    ('demo-urun-001','demo-c1-70-799'),
    ('demo-urun-001','demo-c1-200-1999');
COMMIT;
