import os
import unittest
from uuid import uuid4

import pandas as pd
import psycopg

from autokdd.dmbgn_kaynak import import_frames

DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class SourceImportTests(unittest.TestCase):
    def test_three_datasets_are_atomic_and_idempotent(self):
        archive_id = "test-" + uuid4().hex
        customer_id = "test-user-" + uuid4().hex[:12]
        source_user = "test-source-" + uuid4().hex[:12]
        log = pd.DataFrame([dict(session_id="s1", user_id=source_user, promotion_id="319", campaign_name="C1",
            voucher_min_spend=100, voucher_discount=10, voucher_collect_time="20", voucher_redeem_time="30",
            label=1, dtype="test", user_age_level=2.0, user_gender="0", user_purchase_level=3.0,
            user_trd__orders_cnt_hist=5.0, user_trd__actual_gmv_usd_hist=100.0,
            user_trd__orders_cnt_platform_discount_hist=1.0, user_trd__max_gmv_usd_hist=50.0,
            user_trd__avg_gmv_usd_hist=20.0, user_trd__min_gmv_usd_hist=2.0)])
        events = pd.DataFrame([dict(session_id="s1", promotion_id="319", voucher_min_spend=100,
            voucher_discount_amount=10, voucher_collect_time="20", item_id="42", action_type="cart", type="bef",
            rk=1, action_time="19", item_category_id=2, item_brand_id=3, item_price_level=4.0, label=1)])
        items = pd.DataFrame([dict(item_id="42", atc_emb="0.1 0.2", ord_emb=None, brand_id=3, shop_id=777.0, price_level=4.0)])
        with psycopg.connect(DSN) as conn:
            conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id,kaynak,kaynak_kullanici_id) VALUES (%s,'dmbgn',%s)",
                         (customer_id, source_user))
            conn.execute("INSERT INTO vtysp.urunler (urun_id,ad,kaynak,kaynak_urun_id) VALUES ('dmbgn-urun-42','Ürün 42','dmbgn','42') ON CONFLICT DO NOTHING")
            first = import_frames(conn, log, events, items, archive_id=archive_id)
            self.assertFalse(first["zaten_aktarildi"])
            self.assertTrue(import_frames(conn, log, events, items, archive_id=archive_id)["zaten_aktarildi"])
            self.assertEqual(conn.execute("SELECT user_id,voucher_collect_time,voucher_redeem_time FROM kaynak.dmbgn_ham_oturumlar WHERE arsiv_id=%s", (archive_id,)).fetchone(), (source_user, 20, 30))
            self.assertEqual(conn.execute("SELECT action_type,type,action_time FROM kaynak.dmbgn_ham_davranislar WHERE arsiv_id=%s", (archive_id,)).fetchone(), ("cart", "bef", 19))
            self.assertEqual(conn.execute("SELECT atc_emb,ord_emb,shop_id FROM kaynak.dmbgn_ham_urunler WHERE arsiv_id=%s", (archive_id,)).fetchone(), ("0.1 0.2", None, 777.0))
            self.assertEqual(conn.execute("SELECT magaza_id FROM vtysp.urunler WHERE urun_id='dmbgn-urun-42'").fetchone(), ("777",))
            profile_row = conn.execute("""
                SELECT cinsiyet, yas_seviyesi, alisveris_seviyesi, alisveris_sikligi,
                       ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
                       en_yuksek_siparis, en_dusuk_siparis
                FROM vtysp.musteri_profilleri WHERE musteri_id=%s
            """, (customer_id,)).fetchone()
            self.assertEqual(profile_row, ("0", 2, 3, 5, 20, 100, 1, 50, 2))
            with self.assertRaises(ValueError):
                import_frames(conn, log, events, items.iloc[0:0], archive_id=archive_id)
            conn.rollback()

    def test_missing_columns_does_not_create_partial_archive(self):
        archive_id = "test-" + uuid4().hex
        with psycopg.connect(DSN) as conn:
            with self.assertRaises(ValueError):
                import_frames(conn, pd.DataFrame([{"user_id": "incomplete"}]), pd.DataFrame(), pd.DataFrame(), archive_id=archive_id)
            self.assertIsNone(conn.execute("SELECT 1 FROM kaynak.dmbgn_arsiv WHERE arsiv_id=%s", (archive_id,)).fetchone())
