\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE vtysp.veri_partileri ADD COLUMN IF NOT EXISTS girdi jsonb;
-- Başlığı bile geçersiz olan isteklerin denetim kaydı.
CREATE TABLE IF NOT EXISTS vtysp.gecersiz_girdiler (
    kosu_id text PRIMARY KEY,
    zaman timestamptz NOT NULL DEFAULT clock_timestamp(),
    girdi text NOT NULL,
    hatalar jsonb NOT NULL
);
COMMIT;
