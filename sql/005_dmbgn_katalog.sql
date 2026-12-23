\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE vtysp.urun_kombinasyonlari ADD COLUMN IF NOT EXISTS esleme_kaynagi text;

CREATE TEMP TABLE dmbgn_aday (
    id text PRIMARY KEY, kampanya text, kaynak_kampanya text, indirim numeric,
    sepet numeric, birim text, kayit integer, kupon integer
) ON COMMIT DROP;
CREATE TEMP TABLE dmbgn_kupon (
    id text PRIMARY KEY, kombinasyon text, kaynak_kupon text, kayit integer
) ON COMMIT DROP;
\copy dmbgn_aday FROM 'examples/aday_havuzu/adaylar.csv' CSV HEADER
\copy dmbgn_kupon FROM 'examples/aday_havuzu/kuponlar.csv' CSV HEADER

INSERT INTO vtysp.urun_kombinasyonlari (urun_id, kombinasyon_id, esleme_kaynagi)
SELECT 'demo-urun-001', id, 'dmbgn_demo' FROM dmbgn_aday
ON CONFLICT (urun_id, kombinasyon_id) DO UPDATE SET esleme_kaynagi=EXCLUDED.esleme_kaynagi
WHERE vtysp.urun_kombinasyonlari.esleme_kaynagi IS DISTINCT FROM EXCLUDED.esleme_kaynagi;

WITH temsilciler AS (
    SELECT DISTINCT ON (kombinasyon) id FROM dmbgn_kupon
    ORDER BY kombinasyon, kayit DESC, id COLLATE "C"
)
UPDATE vtysp.kuponlar q SET atanabilir=true
FROM temsilciler t WHERE q.kupon_id=t.id AND NOT q.atanabilir;
COMMIT;
