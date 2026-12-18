import os
import unittest

from autokdd.demo import process
from autokdd.elle import FIELDS, read, validate
from autokdd.katalog import coupon_page, form_catalog
from autokdd.teklif import accepted_offers, handle


DSN = os.environ.get("VTYS_TEST_DSN")


class ManualBatchTests(unittest.TestCase):
    def setUp(self):
        self.batch = read("examples/b02/gecerli.json")
        self.first = self.batch["satirlar"][0]

    def codes(self):
        return {e["kod"] for e in validate(self.batch)["hatalar"]}

    def test_optional_score(self):
        del self.first["skor_bilgisi"]
        self.assertEqual(validate(self.batch)["durum"], "dogrulandi")

    def test_wrong_product(self):
        response = validate(read("examples/b02/hatali.json"))
        self.assertEqual([(e["satir_anahtari"], e["kod"]) for e in response["hatalar"]],
                         [("b", "urun_kombinasyon_eslesmiyor")])

    def test_repeated_row(self):
        self.batch["satirlar"].append(self.first)
        self.assertEqual(self.codes(), {"tekrar_satir_anahtari", "tekrar_kupon"})

    def test_amount(self):
        self.first["indirim_tutari"] = "0.00"
        self.assertIn("katalog_uyusmazligi", self.codes())

    def test_exclusive_end(self):
        self.first["gecerlilik_bitisi"] = self.batch["teklif_kesimi"]
        self.assertIn("gecersiz_tarih_araligi", self.codes())

    def test_future_score(self):
        self.first["skor_bilgisi"]["skor_zamani"] = self.first["gecerlilik_bitisi"]
        self.assertIn("gecersiz_skor", self.codes())

    def test_bad_score(self):
        self.first["skor_bilgisi"]["skor"] = 64
        self.assertIn("sozlesme", self.codes())

    def test_missing_key(self):
        del self.first["kupon_id"]
        self.assertIn("sozlesme", self.codes())


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class LiveCatalogTests(unittest.TestCase):
    def test_new_catalog_candidate_and_real_assignment_count(self):
        def find_coupon():
            return next(row for row in form_catalog(DSN, ["demo-urun-001"]) if row["kupon_id"] == "demo-kupon-13")

        coupon = find_coupon()
        first_page = coupon_page(DSN, "demo-urun-001", "", "")
        next_page = coupon_page(DSN, "demo-urun-001", first_page["sonraki"], "")
        self.assertEqual(len({record["kupon_id"] for record in first_page["kuponlar"] + next_page["kuponlar"]}), 40)
        unassignable = coupon_page(DSN, "demo-urun-001", "", "demo-kupon-436")["kuponlar"]
        self.assertEqual([(record["kupon_id"], record["atanabilir"]) for record in unassignable],
                         [("demo-kupon-436", False)])
        initial_count = coupon["atanan_musteri"]
        batch = read("examples/b02/gecerli.json")
        batch["parti_id"] = "test-b03-katalog"
        row = batch["satirlar"][0]
        row.update({key: coupon[key] for key in FIELDS}, musteri_id="test-b03-katalog")
        batch["satirlar"] = [row]
        self.assertEqual(process([batch], DSN)[0]["aktarilan"], 1)
        offer = handle(dict(islem="ilk", parti_id=batch["parti_id"], musteri_id=row["musteri_id"],
                            urun_id=row["urun_id"]), DSN)["teklif"]
        self.assertEqual(find_coupon()["atanan_musteri"], initial_count)
        self.assertEqual(accepted_offers(DSN, row["musteri_id"]), [])
        for _ in range(2):
            handle(dict(islem="kabul", teklif_id=offer["teklif_id"]), DSN)
        self.assertEqual(find_coupon()["atanan_musteri"], initial_count + 1)
        self.assertEqual([record["kupon_id"] for record in accepted_offers(DSN, row["musteri_id"])], ["demo-kupon-13"])
