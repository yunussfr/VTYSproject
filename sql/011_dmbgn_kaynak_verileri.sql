\set ON_ERROR_STOP on
BEGIN;

-- Kaynak zamanları anonim sıralardır; gerçek tarih olarak yorumlanmaz.
CREATE TABLE IF NOT EXISTS vtysp.dmbgn_kaynak_arsivleri (
    arsiv_id text PRIMARY KEY,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    oturum_sayisi integer NOT NULL CHECK (oturum_sayisi >= 0),
    davranis_sayisi integer NOT NULL CHECK (davranis_sayisi >= 0),
    urun_sayisi integer NOT NULL CHECK (urun_sayisi >= 0),
    aktarim_zamani timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vtysp.dmbgn_kaynak_oturumlari (
    arsiv_id text NOT NULL REFERENCES vtysp.dmbgn_kaynak_arsivleri,
    satir_no bigint NOT NULL,
    oturum_id text NOT NULL,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar,
    kaynak_musteri_id text NOT NULL,
    kaynak_kupon_id text NOT NULL,
    kampanya text NOT NULL,
    minimum_sepet numeric NOT NULL,
    indirim numeric NOT NULL,
    toplama_sirasi bigint NOT NULL,
    kullanim_sirasi bigint,
    kullanildi boolean NOT NULL,
    veri_bolumu text NOT NULL CHECK (veri_bolumu IN ('train', 'test')),
    yas_seviyesi double precision,
    cinsiyet text,
    alisveris_seviyesi double precision,
    siparis_sayisi double precision,
    toplam_siparis double precision,
    indirimli_siparis_sayisi double precision,
    en_yuksek_siparis double precision,
    ortalama_siparis double precision,
    en_dusuk_siparis double precision,
    PRIMARY KEY (arsiv_id, oturum_id),
    UNIQUE (arsiv_id, satir_no)
);
CREATE INDEX IF NOT EXISTS dmbgn_kaynak_oturum_musteri_idx
    ON vtysp.dmbgn_kaynak_oturumlari (musteri_id, toplama_sirasi, oturum_id);

CREATE TABLE IF NOT EXISTS vtysp.dmbgn_kaynak_davranislari (
    arsiv_id text NOT NULL,
    satir_no bigint NOT NULL,
    oturum_id text NOT NULL,
    kaynak_kupon_id text NOT NULL,
    minimum_sepet numeric NOT NULL,
    indirim numeric NOT NULL,
    toplama_sirasi bigint NOT NULL,
    kaynak_urun_id text NOT NULL,
    davranis text NOT NULL CHECK (davranis IN ('cart', 'order')),
    asama text NOT NULL CHECK (asama IN ('bef', 'aft')),
    sira integer NOT NULL,
    davranis_sirasi bigint NOT NULL,
    kategori_id bigint,
    marka_id bigint,
    fiyat_seviyesi double precision,
    kullanildi boolean NOT NULL,
    PRIMARY KEY (arsiv_id, satir_no),
    FOREIGN KEY (arsiv_id, oturum_id) REFERENCES vtysp.dmbgn_kaynak_oturumlari
);
CREATE INDEX IF NOT EXISTS dmbgn_kaynak_davranis_oturum_idx
    ON vtysp.dmbgn_kaynak_davranislari (arsiv_id, oturum_id, asama, davranis, sira);

CREATE TABLE IF NOT EXISTS vtysp.dmbgn_kaynak_urunleri (
    arsiv_id text NOT NULL REFERENCES vtysp.dmbgn_kaynak_arsivleri,
    satir_no bigint NOT NULL,
    kaynak_urun_id text NOT NULL,
    sepet_gommesi text,
    siparis_gommesi text,
    marka_id bigint,
    magaza_id double precision,
    fiyat_seviyesi double precision,
    PRIMARY KEY (arsiv_id, satir_no)
);
CREATE INDEX IF NOT EXISTS dmbgn_kaynak_urun_kaynak_idx
    ON vtysp.dmbgn_kaynak_urunleri (arsiv_id, kaynak_urun_id, satir_no);
COMMIT;
