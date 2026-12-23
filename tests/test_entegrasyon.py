"""O04 scenarios using real demo batches and PostgreSQL without UI state."""
import os
import unittest

import psycopg

from autokdd.demo import process
from autokdd.elle import read
from autokdd.teklif import OfferError, handle

DSN = os.environ.get("VTYS_TEST_DSN")


def decide(offer, action):
    return handle({"islem": action, "teklif_id": offer["teklif_id"]}, DSN)


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class OfferIntegrationTests(unittest.TestCase):
    def prepare(self, name, *, unscored=(), tied=False):
        batch = read("examples/ornek_parti/gecerli.json")
        batch["parti_id"] = "o04-" + name
        for row in batch["satirlar"]:
            row["musteri_id"] = batch["parti_id"]
            if row["satir_anahtari"] in unscored:
                del row["skor_bilgisi"]
            elif tied:
                row["skor_bilgisi"]["skor"] = 0.6
        # Put the expensive XTS coupon and the last TRY combination first.
        batch["satirlar"].reverse()
        result = process([batch], DSN)[0]
        self.assertEqual(result.get("aktarilan"), 5, result)
        return dict(islem="ilk", musteri_id=batch["parti_id"], parti_id=batch["parti_id"],
                    urun_id="b02-urun")

    def test_missing_score_and_product_boundary(self):
        request = self.prepare("skorsuz", unscored=("a",))
        result = handle(request, DSN)
        self.assertEqual(result["teklif"]["kupon_id"], "kupon-b02-b")
        self.assertEqual({r["kupon_id"] for r in result["adaylar"]},
                         {"kupon-b02-a", "kupon-b02-b", "kupon-b02-c"})
        self.assertEqual([r["kupon_id"] for r in result["adaylar"] if r["skor"] is None],
                         ["kupon-b02-a"])

    def test_no_cross_product_fallback(self):
        request = self.prepare("bos", unscored=("a", "b", "c"))
        self.assertEqual(handle(request, DSN)["durum"], "aday_yok")
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT count(s.skor_id), count(t.teklif_id)
                FROM vtysp.skorlar s LEFT JOIN vtysp.teklifler t USING (skor_id)
                WHERE s.parti_id=%s
            """, (request["parti_id"],)).fetchone(), (2, 0))

    def test_score_ties(self):
        request = self.prepare("esit", tied=True)
        for product, coupon, reason in (
            ("demo-urun-001", "demo-kupon-344", "düşük indirim maliyeti"),
            ("b02-urun", "kupon-b02-a", "sabit kombinasyon sırası"),
        ):
            with self.subTest(product=product):
                offer = handle(dict(request, urun_id=product), DSN)["teklif"]
                self.assertEqual(offer["kupon_id"], coupon)
                self.assertIn(reason, offer["secim_gerekcesi"])

    def test_rejection_does_not_automatically_request(self):
        request = self.prepare("zincir")
        offered = handle(request, DSN)
        self.assertTrue(offered["karsi_teklif_var"])
        first = offered["teklif"]
        self.assertEqual(first["kupon_id"], "kupon-b02-a")
        rejected = decide(first, "ret")
        self.assertEqual(len(rejected["gecmis"]), 1)
        self.assertFalse(rejected["gecmis"][0]["yeni_istek"])
        second = decide(first, "yeni")["teklif"]
        self.assertEqual(second["kupon_id"], "kupon-b02-b")
        # C still improves the minimum, but a third offer is forbidden.
        with self.assertRaises(OfferError):
            decide(second, "yeni")
        final = decide(second, "ret")
        for offer in (first, second):
            for action in ("yeni", "kabul"):
                with self.assertRaises(OfferError):
                    decide(offer, action)
        self.assertEqual([(r["sira"], r["karar"], r["yeni_istek"]) for r in final["gecmis"]],
                         [(1, "ret", True), (2, "ret", False)])

    def test_unsuitable_alternative_closes_chain(self):
        request = self.prepare("alternatifsiz")
        request["urun_id"] = "demo-urun-001"
        offered = handle(request, DSN)
        self.assertFalse(offered["karsi_teklif_var"])
        first = offered["teklif"]
        result = decide(first, "yeni")
        self.assertEqual(result["durum"], "aday_yok")
        self.assertEqual(len(result["gecmis"]), 1)
        self.assertEqual(result["gecmis"][0]["karar"], "ret")
        self.assertTrue(result["gecmis"][0]["yeni_istek"])
        for action in ("kabul", "yeni"):
            with self.assertRaises(OfferError):
                decide(first, action)
