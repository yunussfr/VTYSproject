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
    guncelleme_zamani timestamptz NOT NULL DEFAULT now(),

    -- DMBGN modelinin kullandığı profil ve sipariş bilgileri.
    cinsiyet text,
    yas_seviyesi smallint,
    alisveris_seviyesi smallint,
    toplam_siparis numeric(14,2) NOT NULL DEFAULT 0.00,
    indirimli_siparis_sayisi integer NOT NULL DEFAULT 0,
    en_yuksek_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    en_dusuk_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    profil_kaynagi text NOT NULL DEFAULT 'panel',
    CONSTRAINT musteri_profilleri_cinsiyet_chk
        CHECK (cinsiyet IS NULL OR cinsiyet IN ('0', '1', 'default')),
    CONSTRAINT musteri_profilleri_yas_chk
        CHECK (yas_seviyesi IS NULL OR yas_seviyesi BETWEEN 0 AND 8),
    CONSTRAINT musteri_profilleri_alisveris_chk
        CHECK (alisveris_seviyesi IS NULL OR alisveris_seviyesi IN (-1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)),
    CONSTRAINT musteri_profilleri_tutar_chk
        CHECK (toplam_siparis >= 0 AND indirimli_siparis_sayisi >= 0
               AND en_yuksek_siparis >= 0 AND en_dusuk_siparis >= 0),
    CONSTRAINT musteri_profilleri_kaynak_chk
        CHECK (profil_kaynagi IN ('panel', 'vitrin', 'dmbgn'))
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
