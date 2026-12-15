-- 001_init.sql bu tanımları her veri alanında ayrı çalıştırır.
CREATE DOMAIN kimlik AS text CHECK (VALUE ~ '^[^[:space:]]+$');
CREATE DOMAIN tutar AS numeric(12,2) CHECK (VALUE >= 0 AND VALUE <> 'NaN');

CREATE TABLE kullanicilar (
    musteri_id kimlik PRIMARY KEY,
    kaynak kimlik,
    kaynak_kullanici_id kimlik,
    CHECK ((kaynak IS NULL) = (kaynak_kullanici_id IS NULL)),
    UNIQUE (kaynak, kaynak_kullanici_id)
);
CREATE TABLE urunler (
    urun_id kimlik PRIMARY KEY,
    ad text NOT NULL,
    kategori_id kimlik,
    marka_id kimlik,
    fiyat_seviyesi integer
);
CREATE TABLE kampanyalar (
    kampanya_id kimlik PRIMARY KEY,
    kaynak_kampanya_id kimlik,
    para_birimi text NOT NULL CHECK (para_birimi ~ '^[A-Z]{3}$'),
    aktif boolean NOT NULL DEFAULT false,
    butce tutar NOT NULL,
    odul_puani integer CHECK (odul_puani > 0)
);
CREATE TABLE kombinasyonlar (
    kombinasyon_id kimlik PRIMARY KEY,
    kampanya_id kimlik NOT NULL REFERENCES kampanyalar,
    indirim_tutari tutar NOT NULL,
    minimum_sepet_tutari tutar NOT NULL,
    UNIQUE (kampanya_id, indirim_tutari, minimum_sepet_tutari)
);
CREATE TABLE kuponlar (
    kupon_id kimlik PRIMARY KEY,
    kombinasyon_id kimlik NOT NULL REFERENCES kombinasyonlar,
    kaynak_kupon_id kimlik,
    atanabilir boolean NOT NULL DEFAULT false,
    UNIQUE (kupon_id, kombinasyon_id)
);
CREATE TABLE urun_kombinasyonlari (
    urun_id kimlik REFERENCES urunler,
    kombinasyon_id kimlik REFERENCES kombinasyonlar,
    PRIMARY KEY (urun_id, kombinasyon_id)
);

CREATE TABLE veri_partileri (
    parti_id kimlik PRIMARY KEY,
    sozlesme_surumu integer NOT NULL CHECK (sozlesme_surumu = 1),
    kaynak text NOT NULL CHECK (kaynak IN ('elle','uretici','dmbgn')),
    icerik_sha256 text NOT NULL CHECK (icerik_sha256 ~ '^[0-9a-f]{64}$'),
    olusturma_zamani timestamptz NOT NULL,
    teklif_kesimi timestamptz,
    tohum bigint,
    uretici_surumu kimlik,
    CHECK (kaynak <> 'uretici' OR (tohum IS NOT NULL AND uretici_surumu IS NOT NULL)),
    CHECK (kaynak <> 'dmbgn' OR teklif_kesimi IS NOT NULL)
);
CREATE TABLE autokdd_kosulari (
    kosu_id kimlik PRIMARY KEY,
    parti_id kimlik NOT NULL REFERENCES veri_partileri,
    baslangic timestamptz NOT NULL DEFAULT now(),
    bitis timestamptz CHECK (bitis >= baslangic),
    durum text NOT NULL CHECK (durum IN ('suruyor','basarili','hatali')),
    satir_sayisi integer NOT NULL CHECK (satir_sayisi >= 0),
    aktarilan integer NOT NULL DEFAULT 0 CHECK (aktarilan BETWEEN 0 AND satir_sayisi),
    hata_ozeti text,
    UNIQUE (parti_id, kosu_id)
);
CREATE TABLE hatalar (
    hata_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kosu_id kimlik NOT NULL REFERENCES autokdd_kosulari,
    satir_anahtari text,
    alan text,
    kod kimlik NOT NULL,
    mesaj text NOT NULL
);
CREATE TABLE parti_satirlari (
    parti_id kimlik,
    satir_anahtari kimlik,
    kosu_id kimlik NOT NULL,
    musteri_id kimlik NOT NULL REFERENCES kullanicilar,
    urun_id kimlik NOT NULL,
    kombinasyon_id kimlik NOT NULL,
    kupon_id kimlik NOT NULL,
    gecerlilik_baslangici timestamptz NOT NULL,
    gecerlilik_bitisi timestamptz NOT NULL,
    kaynak_oturum_id kimlik,
    PRIMARY KEY (parti_id, satir_anahtari),
    FOREIGN KEY (parti_id, kosu_id) REFERENCES autokdd_kosulari (parti_id, kosu_id),
    FOREIGN KEY (urun_id, kombinasyon_id) REFERENCES urun_kombinasyonlari,
    FOREIGN KEY (kupon_id, kombinasyon_id) REFERENCES kuponlar (kupon_id, kombinasyon_id),
    CHECK (gecerlilik_baslangici < gecerlilik_bitisi)
);
CREATE INDEX ON parti_satirlari (musteri_id, urun_id);
CREATE TABLE skorlar (
    skor_id kimlik PRIMARY KEY,
    parti_id kimlik NOT NULL,
    satir_anahtari kimlik NOT NULL,
    skor numeric NOT NULL CHECK (skor BETWEEN 0 AND 1),
    tur text NOT NULL CHECK (tur IN ('hazir_dmbgn','sabit_dmbgn','temsili')),
    skor_hedefi text NOT NULL CHECK (skor_hedefi = 'voucher_redeemed_if_collected'),
    skor_kaynagi text NOT NULL CHECK (skor_kaynagi <> ''),
    model_kosu_id kimlik NOT NULL,
    skor_zamani timestamptz NOT NULL,
    veri_kesimi timestamptz,
    kaynak_toplama_sirasi bigint CHECK (kaynak_toplama_sirasi >= 0),
    CHECK (tur <> 'sabit_dmbgn' OR veri_kesimi IS NOT NULL),
    UNIQUE (parti_id, satir_anahtari),
    FOREIGN KEY (parti_id, satir_anahtari) REFERENCES parti_satirlari
);
CREATE TABLE teklifler (
    teklif_id kimlik PRIMARY KEY,
    skor_id kimlik NOT NULL REFERENCES skorlar,
    onceki_teklif_id kimlik UNIQUE REFERENCES teklifler,
    sira smallint NOT NULL,
    teklif_zamani timestamptz NOT NULL,
    secim_gerekcesi text NOT NULL,
    karar text CHECK (karar IN ('kabul','ret')),
    karar_zamani timestamptz CHECK (karar_zamani >= teklif_zamani),
    yeni_teklif_istek_zamani timestamptz,
    CHECK ((sira = 1 AND onceki_teklif_id IS NULL) OR
           (sira = 2 AND onceki_teklif_id IS NOT NULL AND onceki_teklif_id <> teklif_id)),
    CHECK ((karar IS NULL) = (karar_zamani IS NULL)),
    CHECK (yeni_teklif_istek_zamani IS NULL OR
           (sira = 1 AND karar IS NOT DISTINCT FROM 'ret' AND yeni_teklif_istek_zamani >= karar_zamani))
);
CREATE TABLE atamalar (
    teklif_id kimlik PRIMARY KEY REFERENCES teklifler,
    atama_zamani timestamptz NOT NULL,
    gozlenen_kullanim boolean
);
CREATE TABLE oduller (
    teklif_id kimlik PRIMARY KEY REFERENCES atamalar,
    puan integer NOT NULL CHECK (puan > 0),
    hareket_zamani timestamptz NOT NULL
);
