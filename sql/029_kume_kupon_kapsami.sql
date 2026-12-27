\set ON_ERROR_STOP on
BEGIN;

-- Tekil küme kuponlarında seçim anındaki kategoriyi de sakla.
ALTER TABLE vtysp.kapsamli_kuponlar
    DROP CONSTRAINT IF EXISTS kapsamli_kuponlar_check1,
    DROP CONSTRAINT IF EXISTS kapsamli_kupon_urun_kapsami_chk;

ALTER TABLE vtysp.kapsamli_kuponlar
    ADD CONSTRAINT kapsamli_kupon_urun_kapsami_chk CHECK (
        (urun_kapsami = 'urun' AND urun_id IS NOT NULL AND
            (kategori_adi IS NULL OR (hedef_turu = 'kume' AND btrim(kategori_adi) <> '')))
        OR (urun_kapsami = 'kategori' AND kategori_adi IS NOT NULL
            AND btrim(kategori_adi) <> '' AND urun_id IS NULL)
        OR (urun_kapsami = 'tum_urunler' AND urun_id IS NULL AND kategori_adi IS NULL)
    );

-- Mevcut kuralların kararları ve pasife alma işlemleri korunur.
CREATE OR REPLACE FUNCTION vtysp.kume_kupon_kapsamini_dogrula() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.hedef_turu <> 'kume' THEN
        RETURN NEW;
    END IF;

    IF NEW.surekli OR NEW.urun_kapsami NOT IN ('kategori', 'urun')
        OR NEW.kategori_adi IS NULL OR btrim(NEW.kategori_adi) = '' THEN
        RAISE EXCEPTION 'Küme kuponu için kategori ve süreli ürün kapsamı gerekli.'
            USING ERRCODE = 'check_violation';
    END IF;

    PERFORM 1 FROM vtysp.urunler
    WHERE kategori_adi = NEW.kategori_adi
        AND (NEW.urun_kapsami = 'kategori' OR urun_id = NEW.urun_id)
    LIMIT 1 FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Seçilen ürün veya kategori kapsamı katalogla eşleşmiyor.'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER kume_kupon_kapsamini_dogrula
    BEFORE INSERT OR UPDATE OF hedef_turu, urun_kapsami, urun_id, kategori_adi, surekli
    ON vtysp.kapsamli_kuponlar FOR EACH ROW
    EXECUTE FUNCTION vtysp.kume_kupon_kapsamini_dogrula();

-- Boş kurulumda örnek kahve setini kategori akışında da kullanılabilir kıl.
UPDATE vtysp.urunler SET kategori_adi = 'Kahve'
WHERE urun_id = 'b02-urun' AND kategori_adi IS NULL;

COMMIT;
