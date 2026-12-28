\set ON_ERROR_STOP on
SELECT pg_advisory_lock(8042026);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'demo')
     AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'vtysp') THEN
    ALTER SCHEMA demo RENAME TO vtysp;
  END IF;
END $$;
SELECT to_regclass('vtysp.veri_partileri') IS NULL AS schema_missing \gset
\if :schema_missing
  \ir 001_init.sql
\endif
SELECT NOT EXISTS (SELECT FROM vtysp.urunler WHERE urun_id='demo-urun-001') AS demo_missing \gset
\if :demo_missing
  \ir 002_demo.sql
\endif
SELECT NOT EXISTS (SELECT FROM vtysp.urunler WHERE urun_id='b02-urun') AS ornek_parti_eksik \gset
\if :ornek_parti_eksik
  \ir 003_ornek_parti.sql
\endif
\ir 004_autokdd.sql
\ir 005_dmbgn_katalog.sql
\ir 006_musteri_uzayi.sql
\ir 007_musteri_profilleri.sql
\ir 008_vitrin_olaylari.sql
\ir 009_dmbgn_urunler.sql
\ir 010_kume_teklifleri.sql
\ir 011_dmbgn_kaynak_verileri.sql
\ir 013_vitrin_sepet.sql
\ir 014_hesaplar.sql
\ir 015_vitrin_oturumlari.sql
\ir 016_kaynak_dmbgn_ham.sql
\ir 017_sema_ayrimi_ve_nf.sql
\ir 018_vitrin_puanlari.sql
\ir 019_puan_kurallari_ve_otomatik_yazim.sql
\ir 020_kume_kupon_kararlari.sql
\ir 021_backend_guvenlik_ve_fiyat.sql
\ir 022_kupon_kapsami.sql
\ir 023_davranis_kumeleme.sql
\ir 024_baglantili_kuponlar.sql
\ir 025_kategori_surekli_ve_puan_akisi.sql
\ir 026_canli_hesaplar.sql
\ir 027_urun_arama.sql
\ir 028_urun_kategorileri.sql
\ir 029_kume_kupon_kapsami.sql
\ir 030_esit_baslangic_puani.sql
\ir 030_altin_adaylar_ve_baslangic_puani.sql
\ir 031_tahmin_ve_sepet_gecmisi.sql
\ir 032_kupon_islem_gecmisi.sql
SELECT pg_advisory_unlock(8042026);
