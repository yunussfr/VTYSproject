\set ON_ERROR_STOP on
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION vtysp.urun_arama_metni(metin text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT lower(translate(normalize(metin), 'ÇĞİIÖŞÜçğıöşü', 'cgiiosucgiosu'))
$$;

CREATE INDEX IF NOT EXISTS urunler_arama_metni_idx ON vtysp.urunler USING gin
    (vtysp.urun_arama_metni(urun_id || ' ' || ad || ' ' || coalesce(kategori_adi, '')
        || ' ' || coalesce(kategori_id, '') || ' ' || coalesce(marka_id, '') || ' ' || coalesce(magaza_id, '')) gin_trgm_ops);

COMMIT;
