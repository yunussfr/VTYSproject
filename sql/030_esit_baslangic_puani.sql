\set ON_ERROR_STOP on
BEGIN;

-- Başlangıç puanı artık rastgele değil: her müşteri 50 puanla başlar, fark yalnız davranıştan doğar.
ALTER TABLE vtysp.vitrin_puanlari ALTER COLUMN baslangic SET DEFAULT 50;
UPDATE vtysp.vitrin_puanlari SET baslangic = 50 WHERE baslangic <> 50;

COMMIT;
