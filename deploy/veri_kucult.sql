-- Canlı ortam için veritabanını küçültür (Supabase ücretsiz katmanı: 500 MB).
--
-- Tam veritabanının bir KOPYASI üzerinde çalıştırın; asıl geliştirme veritabanına uygulamayın:
--   createdb vtys_canli && pg_dump -Fc vtys | pg_restore -d vtys_canli --no-owner
--   psql -X -d vtys_canli -f deploy/veri_kucult.sql
--
-- Ne kalır:
--   * Bütün müşteri kayıtları, profiller, 3B harita koordinatları, kupon kataloğu ve
--     vitrin/panel geçmişi (bunlar zaten küçüktür).
--   * Ham DMBGN oturumları ve davranışları yalnız "tutulan" müşteriler için:
--     3B haritadaki müşteriler, hesabı olanlar, vitrin hareketi olanlar ve sunum müşterileri.
--   * Ürün kataloğu yalnız bu davranışlarda geçen ya da herhangi bir kayıtta
--     (vitrin hareketi, sepet, puan, teklif, parti) kullanılmış ürünlerden oluşur.
-- Ne gider: haritada olmayan müşterilerin ham geçmişi ve hiçbir yerde kullanılmayan ürünler.
-- Sonuç: haritada olmayan müşteriler "DMBGN geçmişi yok" gibi davranır; sunum akışları değişmez.

\set ON_ERROR_STOP on
\timing off
BEGIN;

-- 1. Ham geçmişi tutulacak müşteriler
CREATE TEMP TABLE tut_musteri ON COMMIT DROP AS
SELECT musteri_id FROM vtysp.musteri_uzay_koordinatlari
UNION SELECT musteri_id FROM vtysp.hesaplar WHERE musteri_id IS NOT NULL
UNION SELECT musteri_id FROM vtysp.vitrin_olaylari
UNION SELECT musteri_id FROM vtysp.vitrin_oturumlari WHERE musteri_id IS NOT NULL
UNION SELECT 'dmbgn-' || no FROM unnest(ARRAY['6777', '3912', '11420', '4875', '9648', '12672']) AS no;

CREATE TEMP TABLE tut_kaynak_kullanici ON COMMIT DROP AS
SELECT DISTINCT k.kaynak_kullanici_id AS user_id
FROM vtysp.kullanicilar k JOIN tut_musteri t USING (musteri_id)
WHERE k.kaynak = 'dmbgn';

-- 2. Ham oturum ve davranışlar: tutulanları ayır, tabloları boşalt, geri yaz
CREATE TEMP TABLE o ON COMMIT DROP AS
SELECT s.* FROM kaynak.dmbgn_ham_oturumlar s
WHERE s.user_id IN (SELECT user_id FROM tut_kaynak_kullanici);

CREATE TEMP TABLE d ON COMMIT DROP AS
SELECT b.* FROM kaynak.dmbgn_ham_davranislar b
JOIN o ON o.arsiv_id = b.arsiv_id AND o.session_id = b.session_id;

TRUNCATE kaynak.dmbgn_ham_davranislar, kaynak.dmbgn_ham_oturumlar;
INSERT INTO kaynak.dmbgn_ham_oturumlar SELECT * FROM o;
INSERT INTO kaynak.dmbgn_ham_davranislar SELECT * FROM d;

-- 3. Tutulacak ürünler
CREATE TEMP TABLE tut_urun (urun_id text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO tut_urun
SELECT urun_id FROM vtysp.urunler WHERE kaynak IS DISTINCT FROM 'dmbgn'
UNION SELECT u.urun_id FROM vtysp.urunler u WHERE u.kaynak = 'dmbgn'
      AND u.kaynak_urun_id IN (SELECT DISTINCT item_id FROM d)
UNION SELECT urun_id FROM vtysp.vitrin_olaylari WHERE urun_id IS NOT NULL
UNION SELECT urun_id FROM vtysp.vitrin_sepeti
UNION SELECT urun_id FROM vtysp.urun_ilgisi
UNION SELECT urun_id FROM vtysp.puan_hareketleri WHERE urun_id IS NOT NULL
UNION SELECT urun_id FROM vtysp.kume_teklifleri WHERE urun_id IS NOT NULL
UNION SELECT urun_id FROM vtysp.parti_satirlari;

DELETE FROM vtysp.urun_kombinasyonlari uk
WHERE NOT EXISTS (SELECT 1 FROM tut_urun t WHERE t.urun_id = uk.urun_id);
DELETE FROM vtysp.urunler u
WHERE NOT EXISTS (SELECT 1 FROM tut_urun t WHERE t.urun_id = u.urun_id);

-- 4. Ham ürün satırları: yalnız katalogda kalan ürünler
CREATE TEMP TABLE hu ON COMMIT DROP AS
SELECT h.* FROM kaynak.dmbgn_ham_urunler h
WHERE h.item_id IN (SELECT kaynak_urun_id FROM vtysp.urunler WHERE kaynak = 'dmbgn');
TRUNCATE kaynak.dmbgn_ham_urunler;
INSERT INTO kaynak.dmbgn_ham_urunler SELECT * FROM hu;

-- 5. Arşiv özetindeki satır sayıları gerçek içeriği göstersin
UPDATE kaynak.dmbgn_arsiv a SET
  oturum_satir_sayisi   = (SELECT count(*) FROM kaynak.dmbgn_ham_oturumlar   x WHERE x.arsiv_id = a.arsiv_id),
  davranis_satir_sayisi = (SELECT count(*) FROM kaynak.dmbgn_ham_davranislar x WHERE x.arsiv_id = a.arsiv_id),
  urun_satir_sayisi     = (SELECT count(*) FROM kaynak.dmbgn_ham_urunler     x WHERE x.arsiv_id = a.arsiv_id);

SELECT (SELECT count(*) FROM tut_musteri)                     AS tutulan_musteri,
       (SELECT count(*) FROM kaynak.dmbgn_ham_oturumlar)      AS oturum,
       (SELECT count(*) FROM kaynak.dmbgn_ham_davranislar)    AS davranis,
       (SELECT count(*) FROM vtysp.urunler)                   AS urun,
       (SELECT count(*) FROM vtysp.urun_kombinasyonlari)      AS urun_kombinasyonu,
       (SELECT count(*) FROM kaynak.dmbgn_ham_urunler)        AS ham_urun;
COMMIT;
