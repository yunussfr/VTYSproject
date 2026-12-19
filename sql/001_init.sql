\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA vtysp;
SET LOCAL search_path = vtysp;
\ir tables.sql

CREATE SCHEMA kaynak;
SET LOCAL search_path = kaynak;
\ir tables.sql
ALTER TABLE kampanyalar ADD CHECK (para_birimi <> 'XTS');
ALTER TABLE veri_partileri ADD CHECK (kaynak = 'elle');
ALTER TABLE skorlar ADD CHECK (tur <> 'temsili' AND veri_kesimi IS NOT NULL);
COMMIT;
