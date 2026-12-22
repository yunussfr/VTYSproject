\set ON_ERROR_STOP on
BEGIN;

ALTER TABLE vtysp.puan_teklifleri ADD COLUMN IF NOT EXISTS baglanti_musteri_id vtysp.kimlik
    REFERENCES vtysp.kullanicilar(musteri_id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION vtysp.en_guclu_musteri_bagi(p_musteri text)
RETURNS TABLE (musteri_id vtysp.kimlik, weight numeric)
LANGUAGE sql STABLE AS $$
    SELECT bag.musteri_id, bag.weight
    FROM (
        SELECT hedef_musteri_id AS musteri_id, weight
        FROM vtysp.musteri_korelasyon_baglari WHERE kaynak_musteri_id = p_musteri
        UNION ALL
        SELECT kaynak_musteri_id, weight
        FROM vtysp.musteri_korelasyon_baglari WHERE hedef_musteri_id = p_musteri
    ) AS bag
    ORDER BY bag.weight DESC, bag.musteri_id
    LIMIT 1
$$;

COMMIT;
