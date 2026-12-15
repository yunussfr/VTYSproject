import unittest

from autokdd.elle import read, validate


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
