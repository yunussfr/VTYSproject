import os
import unittest
from uuid import uuid4

import pandas as pd
import psycopg

from autokdd.kaynak_yukle import import_raw_frames

DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class RawSourceImportTests(unittest.TestCase):
    def test_lossless_import_preserves_all_fields_and_is_independent_of_vtysp(self):
        archive_id = "test-raw-" + uuid4().hex
        logs = pd.DataFrame([
            dict(
                session_id="u1_10", label=0, user_id="u1", promotion_id="10",
                voucher_min_spend=500, voucher_discount=50,
                voucher_collect_time="100", voucher_redeem_time="250",
                campaign_name="C3", user_age_level=4.0, user_gender="default",
                user_purchase_level=-1.0, user_trd__orders_cnt_hist=12.0,
                user_trd__actual_gmv_usd_hist=345.67,
                user_trd__orders_cnt_platform_discount_hist=2.0,
                user_trd__max_gmv_usd_hist=80.0, user_trd__avg_gmv_usd_hist=28.8,
                user_trd__min_gmv_usd_hist=5.0, dtype="train",
            ),
            dict(
                session_id="u1_11", label=1, user_id="u1", promotion_id="10",
                voucher_min_spend=600, voucher_discount=60,
                voucher_collect_time="300", voucher_redeem_time="450",
                campaign_name="C3", user_age_level=4.0, user_gender="default",
                user_purchase_level=-1.0, user_trd__orders_cnt_hist=13.0,
                user_trd__actual_gmv_usd_hist=400.0,
                user_trd__orders_cnt_platform_discount_hist=3.0,
                user_trd__max_gmv_usd_hist=80.0, user_trd__avg_gmv_usd_hist=30.7,
                user_trd__min_gmv_usd_hist=5.0, dtype="test",
            ),
        ])
        events = pd.DataFrame([
            dict(
                label=0, session_id="u1_10", promotion_id="10",
                voucher_min_spend=500, voucher_discount_amount=50,
                voucher_collect_time="100", item_id="999", action_type="cart",
                type="bef", rk=1, action_time="90", item_category_id=77,
                item_brand_id=88, item_price_level=3.0,
            )
        ])
        items = pd.DataFrame([
            dict(item_id="999", atc_emb="0.1 0.2", ord_emb=None, brand_id=88, shop_id=1234.0, price_level=3.0),
            dict(item_id="999", atc_emb=None, ord_emb="0.3 0.4", brand_id=89, shop_id=1234.0, price_level=3.0),
        ])
        with psycopg.connect(DSN) as conn:
            first = import_raw_frames(conn, logs, events, items, archive_id=archive_id)
            self.assertFalse(first["zaten_aktarildi"])
            self.assertEqual((first["oturum"], first["davranis"], first["urun"]), (2, 1, 2))
            # Idempotent re-run
            second = import_raw_frames(conn, logs, events, items, archive_id=archive_id)
            self.assertTrue(second["zaten_aktarildi"])
            # label=0 still preserves voucher_redeem_time=250 (not nulled!)
            row0 = conn.execute("""
                SELECT label, voucher_collect_time, voucher_redeem_time, user_gender, user_purchase_level
                FROM kaynak.dmbgn_ham_oturumlar
                WHERE arsiv_id = %s AND session_id = 'u1_10'
            """, (archive_id,)).fetchone()
            self.assertEqual(row0, (0, 100, 250, "default", -1.0))
            # Multi-brand & dual-embedding rows preserved verbatim
            item_rows = conn.execute("""
                SELECT brand_id, shop_id, atc_emb, ord_emb
                FROM kaynak.dmbgn_ham_urunler
                WHERE arsiv_id = %s ORDER BY satir_no
            """, (archive_id,)).fetchall()
            self.assertEqual(item_rows, [
                (88, 1234.0, "0.1 0.2", None),
                (89, 1234.0, None, "0.3 0.4"),
            ])
            # Clean up
            conn.execute("DELETE FROM kaynak.dmbgn_arsiv WHERE arsiv_id = %s", (archive_id,))
            conn.commit()
