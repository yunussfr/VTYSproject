import os
import unittest

from autokdd.katalog import form_catalog, product_detail, products
from autokdd.musteri import generate_storefront_offer
from autokdd.teklif import handle


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class DmbgnProductTests(unittest.TestCase):
    def test_all_dmbgn_products_are_paged_and_searchable(self):
        first = products(DSN)
        self.assertGreaterEqual(first["toplam"], 164917)
        self.assertEqual(len(first["urunler"]), 24)
        following = products(DSN, after=first["sonraki"])
        self.assertGreater(following["urunler"][0]["urun_id"], first["urunler"][-1]["urun_id"])
        found = products(DSN, search="dmbgn-urun-0")["urunler"]
        self.assertIn("dmbgn-urun-0", [row["urun_id"] for row in found])
        detail = product_detail(DSN, "dmbgn-urun-0")
        self.assertEqual((detail["kaynak"], detail["kategori_id"], detail["marka_id"], detail["fiyat_seviyesi"]),
                         ("dmbgn", "3307", "92172", 3))
        self.assertGreater(detail["kupon_sayisi"], 0)

    def test_storefront_offer_uses_product_coupons(self):
        source = generate_storefront_offer(DSN, "test-dmbgn-urun", "dmbgn-urun-0")
        rows = source["parti"]["satirlar"]
        catalog = {row["kupon_id"] for row in form_catalog(DSN, ["dmbgn-urun-0"])}
        self.assertTrue(rows)
        self.assertTrue({row["kupon_id"] for row in rows} <= catalog)
        self.assertEqual({row["urun_id"] for row in rows}, {"dmbgn-urun-0"})
        offer = handle(dict(islem="ilk", parti_id=source["parti"]["parti_id"], musteri_id="test-dmbgn-urun",
                            urun_id="dmbgn-urun-0", secilen_adaylar=True), DSN)
        self.assertEqual(offer["durum"], "teklif")
