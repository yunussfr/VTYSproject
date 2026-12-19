\set ON_ERROR_STOP on
BEGIN;

-- Müşteri hesap ve profil bilgilerini tutan genişletilmiş tablo.
CREATE TABLE IF NOT EXISTS vtysp.musteri_profilleri (
    musteri_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    ad_soyad text NOT NULL CHECK (btrim(ad_soyad) <> ''),
    eposta text,
    telefon text,
    sehir text,
    uyelik_seviyesi text NOT NULL DEFAULT 'Standart'
        CHECK (uyelik_seviyesi IN ('Standart', 'Yeni', 'Premium', 'VIP')),
    tercih_kategori text,
    ortalama_sepet vtysp.tutar NOT NULL DEFAULT 0.00,
    alisveris_sikligi integer NOT NULL DEFAULT 0 CHECK (alisveris_sikligi >= 0),
    notlar text,
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    guncelleme_zamani timestamptz NOT NULL DEFAULT now()
);

-- Örnek demo müşterileri için başlangıç profilleri (varsa üzerine yazmaz).
INSERT INTO vtysp.musteri_profilleri
    (musteri_id, ad_soyad, eposta, telefon, sehir, uyelik_seviyesi, tercih_kategori, ortalama_sepet, alisveris_sikligi, notlar)
SELECT * FROM (VALUES
    ('demo-musteri-001', 'Örnek Müşteri 2', 'demo.musteri001@ornek.local', '0532 000 00 01', 'İstanbul', 'Premium', 'Elektronik ve Yaşam', 1450.00::numeric, 18, 'DMBGN arşiv skorları bulunan sadık örnek müşteri.'),
    ('b02-musteri', 'Örnek Müşteri 1', 'kahve.musteri@ornek.local', '0533 000 00 02', 'Ankara', 'Yeni', 'Kahve ve Mutfak', 349.00::numeric, 4, 'Mağaza vitrini kahve seti örnek hesabı.')
) AS v(musteri_id, ad_soyad, eposta, telefon, sehir, uyelik_seviyesi, tercih_kategori, ortalama_sepet, alisveris_sikligi, notlar)
WHERE EXISTS (SELECT 1 FROM vtysp.kullanicilar k WHERE k.musteri_id = v.musteri_id)
ON CONFLICT (musteri_id) DO NOTHING;

COMMIT;
