\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA vtysp;
SET LOCAL search_path = vtysp;
\ir tables.sql

-- kaynak şeması yalnızca ham DMBGN kaynak veri seti ve onun salt okunur görünümleri içindir (016_kaynak_dmbgn_ham.sql).
CREATE SCHEMA kaynak;
COMMIT;
