\set ON_ERROR_STOP on
BEGIN;

-- 1. Gerçek şema ayrımı: kaynak şemasındaki kullanılmayan 14 eski proje klonu tablosunu kaldır.
DROP TABLE IF EXISTS
    kaynak.oduller,
    kaynak.atamalar,
    kaynak.teklifler,
    kaynak.skorlar,
    kaynak.parti_satirlari,
    kaynak.hatalar,
    kaynak.autokdd_kosulari,
    kaynak.veri_partileri,
    kaynak.urun_kombinasyonlari,
    kaynak.kuponlar,
    kaynak.kombinasyonlar,
    kaynak.kampanyalar,
    kaynak.urunler,
    kaynak.kullanicilar
CASCADE;
DROP DOMAIN IF EXISTS kaynak.kimlik;
DROP DOMAIN IF EXISTS kaynak.tutar;

-- 2. Gerçek şema ayrımı: vtysp şemasındaki kopya 4 ham kaynak tablosunu kaldır (~487 MB kazanç).
DROP TABLE IF EXISTS
    vtysp.dmbgn_kaynak_davranislari,
    vtysp.dmbgn_kaynak_oturumlari,
    vtysp.dmbgn_kaynak_urunleri,
    vtysp.dmbgn_kaynak_arsivleri
CASCADE;

-- 3. kaynak.dmbgn_ham_davranislar doğal aday anahtarı (2NF/BCNF) ve sorgu indeksleri.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'kaynak.dmbgn_ham_davranislar'::regclass
          AND contype = 'u'
          AND conname = 'dmbgn_ham_davranislar_arsiv_id_session_id_action_type_type__key'
    ) AND NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'kaynak.dmbgn_ham_davranislar'::regclass
          AND conname = 'dmbgn_ham_davranis_dogal_anahtar_uq'
    ) THEN
        ALTER TABLE kaynak.dmbgn_ham_davranislar
            ADD CONSTRAINT dmbgn_ham_davranis_dogal_anahtar_uq
            UNIQUE (arsiv_id, session_id, action_type, type, rk);
    END IF;
END $$;

-- 4. 3NF: vtysp.musteri_kumeleri sözlük tablosu ve geçişli bağımlılıkların kaldırılması.
CREATE TABLE IF NOT EXISTS vtysp.musteri_kumeleri (
    cluster_id smallint PRIMARY KEY,
    segment_adi text NOT NULL UNIQUE CHECK (btrim(segment_adi) <> ''),
    segment_etiketi text NOT NULL CHECK (btrim(segment_etiketi) <> '')
);

INSERT INTO vtysp.musteri_kumeleri (cluster_id, segment_adi, segment_etiketi)
VALUES
    (0, 'Premium', 'Sadık Müşteri Kümesi'),
    (1, 'Yeni', 'Yeni Müşteri Kümesi'),
    (2, 'Standart', 'Standart Müşteri Kümesi')
ON CONFLICT (cluster_id) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'vtysp.musteri_uzay_koordinatlari'::regclass
          AND conname = 'musteri_uzay_koordinatlari_cluster_id_fkey'
    ) THEN
        ALTER TABLE vtysp.musteri_uzay_koordinatlari
            ADD CONSTRAINT musteri_uzay_koordinatlari_cluster_id_fkey
            FOREIGN KEY (cluster_id) REFERENCES vtysp.musteri_kumeleri (cluster_id);
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'vtysp.musteri_uzay_koordinatlari'::regclass
          AND conname = 'musteri_uzay_koordinatlari_cluster_id_check'
    ) THEN
        ALTER TABLE vtysp.musteri_uzay_koordinatlari
            DROP CONSTRAINT musteri_uzay_koordinatlari_cluster_id_check;
    END IF;
END $$;

ALTER TABLE vtysp.musteri_uzay_koordinatlari
    DROP COLUMN IF EXISTS segment_adi,
    DROP COLUMN IF EXISTS segment_etiketi;

-- 5. 3NF: vtysp.kume_teklifleri geçişli kolonlarının kaldırılması ve küme FK'si.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'vtysp.kume_teklifleri'::regclass
          AND conname = 'kume_teklifleri_cluster_id_fkey'
    ) THEN
        ALTER TABLE vtysp.kume_teklifleri
            ADD CONSTRAINT kume_teklifleri_cluster_id_fkey
            FOREIGN KEY (cluster_id) REFERENCES vtysp.musteri_kumeleri (cluster_id);
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'vtysp.kume_teklifleri'::regclass
          AND conname = 'kume_teklifleri_cluster_id_check'
    ) THEN
        ALTER TABLE vtysp.kume_teklifleri
            DROP CONSTRAINT kume_teklifleri_cluster_id_check;
    END IF;
END $$;

ALTER TABLE vtysp.kume_teklifleri
    DROP COLUMN IF EXISTS indirim_tutari,
    DROP COLUMN IF EXISTS minimum_sepet_tutari,
    DROP COLUMN IF EXISTS para_birimi;

-- 6. vtysp.urunler tablosuna magaza_id (shop_id) kolonu eklenmesi ve kaynak veriden doldurulması.
ALTER TABLE vtysp.urunler ADD COLUMN IF NOT EXISTS magaza_id vtysp.kimlik;
CREATE INDEX IF NOT EXISTS urunler_magaza_idx
    ON vtysp.urunler (magaza_id) WHERE magaza_id IS NOT NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'vtysp' AND table_name = 'urunler' AND column_name = 'kaynak_urun_id'
    ) THEN
        WITH baskin_magaza AS (
            SELECT DISTINCT ON (item_id)
                   item_id,
                   (shop_id::bigint)::text AS magaza_id
            FROM (
                SELECT item_id, shop_id, count(*) AS n
                FROM kaynak.dmbgn_ham_urunler
                WHERE shop_id IS NOT NULL
                GROUP BY item_id, shop_id
            ) s
            ORDER BY item_id, n DESC, shop_id ASC
        )
        UPDATE vtysp.urunler u
        SET magaza_id = b.magaza_id
        FROM baskin_magaza b
        WHERE u.kaynak = 'dmbgn'
          AND u.kaynak_urun_id = b.item_id
          AND u.magaza_id IS DISTINCT FROM b.magaza_id;
    END IF;
END $$;

-- 7. 3NF: vitrin_oturumlari.giris_profili tekrarını kaldır (tek gerçek kaynak: oturum_profil_degisiklikleri).
DO $$
BEGIN
    IF to_regclass('vtysp.vitrin_oturumlari') IS NOT NULL THEN
        ALTER TABLE vtysp.vitrin_oturumlari DROP COLUMN IF EXISTS giris_profili;
    END IF;
END $$;

ANALYZE vtysp.urunler;
COMMIT;
