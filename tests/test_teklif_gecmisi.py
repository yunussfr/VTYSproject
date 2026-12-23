import os
import unittest

from autokdd.demo import process
from autokdd.teklif import OfferError, handle
from autokdd.uretici import generate

DSN = os.environ.get("VTYS_TEST_DSN")


def first(batch, dsn=None):
    row = batch["satirlar"][0]
    return handle(dict(islem="ilk", parti_id=batch["parti_id"], parti=batch,
                       musteri_id=row["musteri_id"], urun_id=row["urun_id"]), dsn)


def decide(result, action, dsn=None):
    return handle(dict(islem=action, teklif_id=result["teklif"]["teklif_id"]), dsn)


class CardTests(unittest.TestCase):
    def test_preview(self):
        a = first(generate(1)[1])
        self.assertIn("gecerlilik_baslangici", a["teklif"])
        self.assertEqual(a["gecmis"][0]["skor_kaynagi"], "b04-v1")
        decide(a, "ret")
        with self.assertRaises(OfferError):
            decide(a, "kabul")
        b = decide(a, "yeni")
        result = decide(b, "kabul")
        self.assertFalse(result["kalici"])
        self.assertEqual([r["karar"] for r in result["gecmis"]], ["ret", "kabul"])
        self.assertFalse(result["gecmis"][1]["atandi"])
        self.assertEqual(result["gecmis"][1]["puan"], 10)
        with self.assertRaises(OfferError):
            decide(b, "ret")

    @unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
    def test_saved_chain(self):
        batch = generate(1)[1]
        batch["parti_id"] = "test-b06"
        for row in batch["satirlar"]:
            row["musteri_id"] = "test-b06"
        run = process([batch], DSN)[0]
        a = first(batch, DSN)
        self.assertEqual(len(a["adaylar"]), 3)
        self.assertEqual(a["gecmis"][0]["kosu_id"], run["kosu_id"])
        self.assertEqual(a["gecmis"][0]["model_kosu_id"], "b04-v1-1-21")
        self.assertEqual(a["gecmis"][0]["urun_adi"], "Örnek kahve seti")
        b = decide(a, "yeni", DSN)
        with self.assertRaises(OfferError):
            decide(a, "kabul", DSN)
        result = decide(b, "kabul", DSN)
        self.assertTrue(result["kalici"])
        self.assertEqual([r["karar"] for r in result["gecmis"]], ["ret", "kabul"])
        self.assertTrue(result["gecmis"][0]["yeni_istek"])
        self.assertTrue(result["gecmis"][1]["atandi"])
        self.assertEqual(result["gecmis"][1]["puan"], 10)
        self.assertEqual(decide(b, "kabul", DSN), result)
        other = first(batch, DSN)
        self.assertEqual(len(other["gecmis"]), 1)
        self.assertIsNone(decide(other, "kabul", DSN)["gecmis"][0]["puan"])
