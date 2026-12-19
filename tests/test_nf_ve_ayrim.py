"""Şema ayrımı (kaynak vs vtysp), 3NF/BCNF kuralları ve magaza_id doğrulama testleri."""
import os
import unittest
from uuid import uuid4

import psycopg

DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class SchemaSeparationAndNFTests(unittest.TestCase):
    def test_kaynak_and_vtysp_strict_separation(self):
        with psycopg.connect(DSN) as conn:
            kaynak_tables = {
                row[0] for row in conn.execute("""
                    SELECT table_name FROM information_schema.tables
                    WHERE table_schema = 'kaynak' AND table_type = 'BASE TABLE'
                """).fetchall()
            }
            self.assertEqual(
                kaynak_tables,
                {"dmbgn_arsiv", "dmbgn_ham_oturumlar", "dmbgn_ham_davranislar", "dmbgn_ham_urunler"},
            )
            vtysp_source_tables = {
                row[0] for row in conn.execute("""
                    SELECT table_name FROM information_schema.tables
                    WHERE table_schema = 'vtysp' AND table_name LIKE 'dmbgn_kaynak_%'
                """).fetchall()
            }
            self.assertEqual(vtysp_source_tables, set())

            kaynak_views = {
                row[0] for row in conn.execute("""
                    SELECT table_name FROM information_schema.views
                    WHERE table_schema = 'kaynak'
                """).fetchall()
            }
            self.assertTrue(
                {"dmbgn_kullanicilar", "dmbgn_kupon_kosullari", "dmbgn_urun_ozeti"}.issubset(kaynak_views)
            )

    def test_3nf_musteri_kumeleri_and_kume_teklifleri(self):
        with psycopg.connect(DSN) as conn:
            uzay_cols = {
                row[0] for row in conn.execute("""
                    SELECT column_name FROM information_schema.columns
                    WHERE table_schema = 'vtysp' AND table_name = 'musteri_uzay_koordinatlari'
                """).fetchall()
            }
            self.assertNotIn("segment_adi", uzay_cols)
            self.assertNotIn("segment_etiketi", uzay_cols)

            kume_cols = {
                row[0] for row in conn.execute("""
                    SELECT column_name FROM information_schema.columns
                    WHERE table_schema = 'vtysp' AND table_name = 'kume_teklifleri'
                """).fetchall()
            }
            self.assertNotIn("indirim_tutari", kume_cols)
            self.assertNotIn("minimum_sepet_tutari", kume_cols)
            self.assertNotIn("para_birimi", kume_cols)

            oturum_cols = {
                row[0] for row in conn.execute("""
                    SELECT column_name FROM information_schema.columns
                    WHERE table_schema = 'vtysp' AND table_name = 'vitrin_oturumlari'
                """).fetchall()
            }
            self.assertNotIn("giris_profili", oturum_cols)

            clusters = conn.execute(
                "SELECT cluster_id, segment_adi FROM vtysp.musteri_kumeleri ORDER BY cluster_id"
            ).fetchall()
            self.assertEqual(clusters, [(0, "Premium"), (1, "Yeni"), (2, "Standart")])

            # Geçersiz cluster_id FK ihlali ile reddedilmeli
            with self.assertRaises(psycopg.errors.ForeignKeyViolation):
                with conn.transaction():
                    conn.execute("""
                        INSERT INTO vtysp.musteri_uzay_koordinatlari
                            (musteri_id, x, y, z, uniqueness_score, cluster_id)
                        VALUES ('demo-musteri-001', 0, 0, 0, 0.5, 99)
                        ON CONFLICT (musteri_id) DO UPDATE SET cluster_id = 99
                    """)

    def test_urunler_has_magaza_id_and_raw_behavior_natural_key(self):
        archive_id = "test-nk-" + uuid4().hex
        with psycopg.connect(DSN) as conn:
            urun_cols = {
                row[0] for row in conn.execute("""
                    SELECT column_name FROM information_schema.columns
                    WHERE table_schema = 'vtysp' AND table_name = 'urunler'
                """).fetchall()
            }
            self.assertIn("magaza_id", urun_cols)

            with conn.transaction():
                conn.execute("""
                    INSERT INTO kaynak.dmbgn_arsiv (arsiv_id, dosya_adi, sha256, oturum_satir_sayisi, davranis_satir_sayisi, urun_satir_sayisi)
                    VALUES (%s, 't.zip', %s, 1, 2, 0)
                """, (archive_id, "a" * 64))
                conn.execute("""
                    INSERT INTO kaynak.dmbgn_ham_oturumlar (
                        arsiv_id, satir_no, session_id, label, user_id, promotion_id,
                        voucher_min_spend, voucher_discount, voucher_collect_time, campaign_name, dtype
                    ) VALUES (%s, 1, 's1', 0, 'u1', '1', 100, 10, 50, 'C0', 'train')
                """, (archive_id,))
                conn.execute("""
                    INSERT INTO kaynak.dmbgn_ham_davranislar (
                        arsiv_id, satir_no, label, session_id, promotion_id, voucher_min_spend,
                        voucher_discount_amount, voucher_collect_time, item_id, action_type,
                        type, rk, action_time, item_category_id, item_brand_id
                    ) VALUES (%s, 1, 0, 's1', '1', 100, 10, 50, '9', 'cart', 'bef', 1, 40, 1, 1)
                """, (archive_id,))
                with self.assertRaises(psycopg.errors.UniqueViolation):
                    with conn.transaction():
                        conn.execute("""
                            INSERT INTO kaynak.dmbgn_ham_davranislar (
                                arsiv_id, satir_no, label, session_id, promotion_id, voucher_min_spend,
                                voucher_discount_amount, voucher_collect_time, item_id, action_type,
                                type, rk, action_time, item_category_id, item_brand_id
                            ) VALUES (%s, 2, 0, 's1', '1', 100, 10, 50, '9', 'cart', 'bef', 1, 41, 1, 1)
                        """, (archive_id,))
                conn.execute("DELETE FROM kaynak.dmbgn_arsiv WHERE arsiv_id = %s", (archive_id,))
