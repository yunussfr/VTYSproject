import os
import unittest
from datetime import datetime, timezone
from uuid import uuid4

import pandas as pd
import psycopg

from autokdd.dmbgn_kaynak import ARCHIVE_ID, import_frames
from autokdd.dmbgn_teklif import RUN
from autokdd.katalog import form_catalog, product_detail, products
from autokdd.musteri import ProfileValidationError, generate_storefront_offer
from autokdd.teklif import handle


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class DmbgnProductTests(unittest.TestCase):
    def test_all_dmbgn_products_are_paged_and_searchable(self):
        first = products(DSN)
        self.assertGreaterEqual(first["toplam"], 164917)
        self.assertEqual(len(first["urunler"]), 24)
        following = products(DSN, after=first["sonraki"])
        combined = first["urunler"] + following["urunler"]
        self.assertEqual(len({row["urun_id"] for row in combined}), len(combined))
        self.assertEqual([(row["kupon_sayisi"], row["urun_id"]) for row in combined],
                         sorted(((row["kupon_sayisi"], row["urun_id"]) for row in combined),
                                key=lambda row: (-row[0], row[1])))
        found = products(DSN, search="dmbgn-urun-0")["urunler"]
        self.assertIn("dmbgn-urun-0", [row["urun_id"] for row in found])
        detail = product_detail(DSN, "dmbgn-urun-0")
        self.assertEqual((detail["kaynak"], detail["kategori_id"], detail["marka_id"], detail["fiyat_seviyesi"]),
                         ("dmbgn", "3307", "92172", 3))
        self.assertGreater(detail["kupon_sayisi"], 0)

    def test_search_pages_unique_names_after_matching_all_words(self):
        prefix = "arama-" + uuid4().hex[:8]
        with psycopg.connect(DSN) as conn:
            with conn.cursor() as cursor:
                cursor.executemany("""
                    INSERT INTO vtysp.urunler (urun_id, ad, kategori_adi) VALUES (%s, %s, %s)
                """, [(f"{prefix}-{i}", name, "Yoğurt") for i, name in enumerate((
                    "Sütaş Doğal % Yoğurt", "Sütaş Doğal % Yoğurt", "Sütaş Tava Yoğurt", "Başka Yoğurt",
                ))])
        try:
            search = f"YOGURT   {prefix} SUTAS"
            first = products(DSN, search=search, limit=1, unique_names=True)
            second = products(DSN, search=search, after=first["sonraki"], limit=1, unique_names=True)
            self.assertEqual((first["toplam"], second["toplam"], second["sonraki"]), (2, 2, None))
            self.assertEqual([page["urunler"][0]["urun_id"] for page in (first, second)], [f"{prefix}-0", f"{prefix}-2"])
            self.assertEqual(products(DSN, search=search)["toplam"], 3)
            self.assertEqual(products(DSN, search=search + " %", unique_names=True)["toplam"], 1)
            self.assertEqual(products(DSN, search=f"{prefix} sutas", category="Yoğurt")["toplam"], 3)
        finally:
            with psycopg.connect(DSN) as conn:
                conn.execute("DELETE FROM vtysp.urunler WHERE urun_id = ANY(%s)",
                             ([f"{prefix}-{i}" for i in range(4)],))

    def test_storefront_offer_requires_eligible_source_session_and_rescores(self):
        # Kaynak oturumu olmayan müşteri için rastgele örnek skor üretilmez.
        with self.assertRaises(ProfileValidationError):
            generate_storefront_offer(DSN, "test-dmbgn-urun-yok", "dmbgn-urun-0")

        # dmbgn-urun-0 için katalogdaki gerçek bir atanabilir kuponu al ve kaynak oturumu oluştur.
        catalog_rows = form_catalog(DSN, ["dmbgn-urun-0"])
        self.assertTrue(catalog_rows)
        with psycopg.connect(DSN) as conn:
            target = conn.execute("""
                SELECT q.kupon_id, q.kaynak_kupon_id, c.kaynak_kampanya_id,
                       k.minimum_sepet_tutari, k.indirim_tutari
                FROM vtysp.urun_kombinasyonlari uc
                JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                JOIN vtysp.kuponlar q USING (kombinasyon_id)
                WHERE uc.urun_id = 'dmbgn-urun-0' AND q.atanabilir AND c.aktif
                  AND c.butce >= k.indirim_tutari
                  AND q.kaynak_kupon_id IS NOT NULL AND c.kaynak_kampanya_id IS NOT NULL
                ORDER BY q.kupon_id
                LIMIT 1
            """).fetchone()
            self.assertIsNotNone(target)
            kupon_id, src_coupon, src_campaign, min_spend, discount = target
            customer_id = "test-dmbgn-" + uuid4().hex[:10]
            source_user = "src-" + uuid4().hex[:10]
            session_id = "sess-" + uuid4().hex[:10]
            conn.execute(
                "INSERT INTO vtysp.kullanicilar (musteri_id, kaynak, kaynak_kullanici_id) VALUES (%s, 'dmbgn', %s)",
                (customer_id, source_user),
            )
            conn.execute("""
                INSERT INTO kaynak.dmbgn_arsiv (arsiv_id, dosya_adi, sha256, oturum_satir_sayisi, davranis_satir_sayisi, urun_satir_sayisi)
                VALUES (%s, 'test.pkl.zip', %s, 1, 1, 1)
                ON CONFLICT (arsiv_id) DO NOTHING
            """, (ARCHIVE_ID, "0" * 64))
            next_row = conn.execute(
                "SELECT coalesce(max(satir_no), 0) + 1 FROM kaynak.dmbgn_ham_oturumlar WHERE arsiv_id=%s",
                (ARCHIVE_ID,),
            ).fetchone()[0]
            conn.execute("""
                INSERT INTO kaynak.dmbgn_ham_oturumlar (
                    arsiv_id, satir_no, session_id, label, user_id, promotion_id,
                    voucher_min_spend, voucher_discount, voucher_collect_time,
                    campaign_name, dtype
                ) VALUES (%s, %s, %s, 0, %s, %s, %s, %s, 100, %s, 'test')
            """, (ARCHIVE_ID, next_row, session_id, source_user,
                  src_coupon, min_spend, discount, src_campaign))
            next_ev = conn.execute(
                "SELECT coalesce(max(satir_no), 0) + 1 FROM kaynak.dmbgn_ham_davranislar WHERE arsiv_id=%s",
                (ARCHIVE_ID,),
            ).fetchone()[0]
            conn.execute("""
                INSERT INTO kaynak.dmbgn_ham_davranislar (
                    arsiv_id, satir_no, label, session_id, promotion_id, voucher_min_spend,
                    voucher_discount_amount, voucher_collect_time, item_id, action_type,
                    type, rk, action_time, item_category_id, item_brand_id
                ) VALUES (%s, %s, 0, %s, %s, %s, %s, 100, '0', 'cart', 'bef', 1, 90, 0, 0)
            """, (ARCHIVE_ID, next_ev, session_id, src_coupon, min_spend, discount))

        first_page = products(DSN, search="dmbgn-urun-", limit=3, eligible_customer=customer_id)
        self.assertTrue(first_page["urunler"])
        if first_page["sonraki"]:
            second_page = products(DSN, search="dmbgn-urun-", after=first_page["sonraki"], limit=3,
                                   eligible_customer=customer_id)
            ranked = first_page["urunler"] + second_page["urunler"]
            self.assertEqual(len({item["urun_id"] for item in ranked}), len(ranked))
            self.assertEqual([(item["kupon_sayisi"], item["urun_id"]) for item in ranked],
                             sorted(((item["kupon_sayisi"], item["urun_id"]) for item in ranked),
                                    key=lambda item: (-item[0], item[1])))

        def fake_scorer(sessions):
            self.assertEqual(sessions, [session_id])
            return {
                "model_kosu_id": RUN,
                "skor_zamani": datetime.now(timezone.utc).isoformat(),
                "tahminler": [{
                    "oturum_id": session_id,
                    "kaynak_musteri_id": source_user,
                    "kaynak_kupon_id": src_coupon,
                    "kaynak_toplama_sirasi": 100,
                    "veri_bolumu": "test",
                    "skor": 0.8125,
                }],
            }

        source = generate_storefront_offer(DSN, customer_id, "dmbgn-urun-0", scorer=fake_scorer)
        self.assertEqual(source["kaynak_turu"], "sabit_dmbgn")
        rows = source["parti"]["satirlar"]
        self.assertEqual([row["kupon_id"] for row in rows], [kupon_id])
        self.assertEqual({row["urun_id"] for row in rows}, {"dmbgn-urun-0"})
        self.assertEqual(source["sonuc"]["aday_skorlari"][0]["tur"], "sabit_dmbgn")
        offer = handle(dict(islem="ilk", parti_id=source["parti"]["parti_id"], musteri_id=customer_id,
                            urun_id="dmbgn-urun-0", secilen_adaylar=True), DSN)
        self.assertEqual(offer["durum"], "teklif")
        self.assertEqual(offer["teklif"]["kupon_id"], kupon_id)
