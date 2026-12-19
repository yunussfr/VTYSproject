\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE IF NOT EXISTS vtysp.vitrin_oturumlari (
    oturum_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar ON DELETE CASCADE,
    kaynak text NOT NULL CHECK (kaynak IN ('vitrin','yukleme')),
    baslangic timestamptz NOT NULL DEFAULT now(),
    bitis timestamptz,
    son_gecerlilik timestamptz NOT NULL,
    giris_profili jsonb NOT NULL,
    UNIQUE (oturum_id, musteri_id),
    CHECK (bitis >= baslangic AND son_gecerlilik >= baslangic)
);
CREATE INDEX IF NOT EXISTS vitrin_oturum_musteri_idx ON vtysp.vitrin_oturumlari (musteri_id, baslangic DESC);

ALTER TABLE vtysp.vitrin_oturumlari ADD COLUMN IF NOT EXISTS yonetici text;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_constraint WHERE conrelid='vtysp.vitrin_oturumlari'::regclass
               AND conname='vitrin_oturumlari_yonetici_fkey') THEN
        ALTER TABLE vtysp.vitrin_oturumlari DROP CONSTRAINT vitrin_oturumlari_yonetici_fkey;
    END IF;
    ALTER TABLE vtysp.vitrin_oturumlari ADD CONSTRAINT vitrin_oturumlari_yonetici_fkey
        FOREIGN KEY (yonetici) REFERENCES vtysp.hesaplar (kullanici_adi) ON DELETE SET NULL;
END $$;

-- Müşteri profilini son vitrin oturumuyla ilişkilendir; oturum içi değişiklikleri geçmiş tablosunda tut.
ALTER TABLE vtysp.musteri_profilleri ADD COLUMN IF NOT EXISTS son_oturum_id uuid;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='vtysp.musteri_profilleri'::regclass
                   AND conname='musteri_profil_oturum_fk') THEN
        ALTER TABLE vtysp.musteri_profilleri ADD CONSTRAINT musteri_profil_oturum_fk
            FOREIGN KEY (son_oturum_id, musteri_id) REFERENCES vtysp.vitrin_oturumlari (oturum_id, musteri_id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS vtysp.oturum_profil_degisiklikleri (
    degisiklik_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    oturum_id uuid,
    yonetici text REFERENCES vtysp.hesaplar (kullanici_adi) ON DELETE SET NULL,
    kaynak text NOT NULL CHECK (kaynak IN ('dmbgn', 'vitrin', 'panel', 'yukleme')),
    degisiklik_nedeni text NOT NULL CHECK (degisiklik_nedeni IN (
        'oturum_acilis', 'profil_guncelleme', 'siparis_guncelleme', 'panel_guncelleme'
    )),
    ad_soyad text,
    uyelik_seviyesi text,
    tercih_kategori text,
    cinsiyet text,
    yas_seviyesi smallint,
    alisveris_seviyesi smallint,
    alisveris_sikligi integer NOT NULL DEFAULT 0,
    ortalama_sepet vtysp.tutar NOT NULL DEFAULT 0.00,
    toplam_siparis numeric(14,2) NOT NULL DEFAULT 0.00,
    indirimli_siparis_sayisi integer NOT NULL DEFAULT 0,
    en_yuksek_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    en_dusuk_siparis numeric(12,2) NOT NULL DEFAULT 0.00,
    degisiklik_zamani timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (oturum_id, musteri_id) REFERENCES vtysp.vitrin_oturumlari (oturum_id, musteri_id)
);
CREATE INDEX IF NOT EXISTS oturum_profil_degisiklik_musteri_idx
    ON vtysp.oturum_profil_degisiklikleri (musteri_id, degisiklik_zamani DESC, degisiklik_id DESC);
CREATE INDEX IF NOT EXISTS oturum_profil_degisiklik_oturum_idx
    ON vtysp.oturum_profil_degisiklikleri (oturum_id, degisiklik_id DESC);

ALTER TABLE vtysp.vitrin_olaylari ADD COLUMN IF NOT EXISTS oturum_id uuid;
ALTER TABLE vtysp.vitrin_olaylari ADD COLUMN IF NOT EXISTS yuklendi boolean NOT NULL DEFAULT false;
ALTER TABLE vtysp.vitrin_olaylari ADD COLUMN IF NOT EXISTS adet integer NOT NULL DEFAULT 1;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='vtysp.vitrin_olaylari'::regclass
                   AND conname='olay_oturum_fk') THEN
        ALTER TABLE vtysp.vitrin_olaylari ADD CONSTRAINT olay_oturum_fk
          FOREIGN KEY (oturum_id,musteri_id) REFERENCES vtysp.vitrin_oturumlari (oturum_id,musteri_id);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='vtysp.vitrin_olaylari'::regclass
                   AND conname='vitrin_olaylari_adet_chk') THEN
        ALTER TABLE vtysp.vitrin_olaylari ADD CONSTRAINT vitrin_olaylari_adet_chk CHECK (adet > 0);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS vitrin_olay_oturum_idx ON vtysp.vitrin_olaylari (oturum_id,olay_id);

CREATE OR REPLACE VIEW vtysp.model_davranislari AS
SELECT v.musteri_id, v.olay_id, v.olay_turu, v.olay_zamani, u.kaynak_urun_id,
       CASE WHEN u.kategori_id ~ '^[0-9]+$' THEN u.kategori_id::int ELSE 0 END AS kategori_id,
       CASE WHEN u.marka_id ~ '^[0-9]+$' THEN u.marka_id::int ELSE 0 END AS marka_id,
       coalesce(u.fiyat_seviyesi,0) AS fiyat_seviyesi
FROM vtysp.vitrin_olaylari v JOIN vtysp.urunler u USING (urun_id)
WHERE v.olay_turu IN ('sepete_ekle','siparis_ver') AND v.olay_zamani < now()
  AND u.kaynak='dmbgn' AND u.kaynak_urun_id ~ '^[0-9]+$';

-- Her parti için yalnızca tahminde kullanılan alanları sakla.
CREATE TABLE IF NOT EXISTS vtysp.vitrin_model_girdileri (
    parti_id vtysp.kimlik PRIMARY KEY REFERENCES vtysp.veri_partileri ON DELETE CASCADE,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar,
    oturum_id uuid,
    veri_kesimi timestamptz NOT NULL,
    girdi jsonb NOT NULL,
    FOREIGN KEY (oturum_id,musteri_id) REFERENCES vtysp.vitrin_oturumlari (oturum_id,musteri_id)
);
COMMIT;
