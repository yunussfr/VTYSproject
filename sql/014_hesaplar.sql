\set ON_ERROR_STOP on
BEGIN;

-- Tek hesap tablosu: vitrin müşterileri, panel personeli ve kupon modülüne bağlanan mağaza.
-- Müşteri hesabı bir müşteri kaydına bağlıdır; personel ve mağaza hesaplarının müşterisi yoktur.
-- Oturumlar imzalı çerezle tutulur, ayrı oturum tablosu yoktur.
CREATE TABLE IF NOT EXISTS vtysp.hesaplar (
    kullanici_adi    text PRIMARY KEY
                     CHECK (kullanici_adi = lower(btrim(kullanici_adi)) AND kullanici_adi <> ''),
    sifre_ozeti      text NOT NULL CHECK (sifre_ozeti LIKE 'scrypt$%'),
    rol              text NOT NULL CHECK (rol IN ('musteri', 'personel', 'magaza')),
    musteri_id       vtysp.kimlik UNIQUE REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    CHECK ((rol = 'musteri') = (musteri_id IS NOT NULL))
);

COMMIT;
