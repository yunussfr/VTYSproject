import os
import unittest
from concurrent.futures import ThreadPoolExecutor

import psycopg
from psycopg.rows import dict_row

from autokdd.demo import process
from autokdd.elle import read
from autokdd.teklif import OfferError, better, choose, handle, preview_rows, stored

DSN = os.environ.get("VTYS_TEST_DSN")


def start(batch, product="b02-urun"):
    return dict(islem="ilk", parti=batch, parti_id=batch["parti_id"],
                musteri_id="b02-musteri", urun_id=product)


def act(offer, action, dsn=None):
    return handle(dict(islem=action, teklif_id=offer["teklif_id"]), dsn)


class SelectionTests(unittest.TestCase):
    def setUp(self):
        self.batch = read("examples/ornek_parti/gecerli.json")

    def test_chain(self):
        first = handle(start(self.batch))["teklif"]
        self.assertEqual(first["kupon_id"], "kupon-b02-a")
        self.assertEqual(act(first, "ret")["durum"], "reddedildi")
        second = act(first, "yeni")["teklif"]
        self.assertEqual(second["kupon_id"], "kupon-b02-b")
        for offer in (first, second):
            with self.assertRaises(OfferError):
                act(offer, "yeni")
        self.assertEqual(act(second, "ret")["durum"], "reddedildi")

    def test_no_tradeoff(self):
        first = handle(start(self.batch, "demo-urun-001"))["teklif"]
        self.assertEqual(first["kupon_id"], "demo-kupon-344")
        self.assertEqual(act(first, "yeni")["durum"], "aday_yok")
        with self.assertRaises(OfferError):
            act(first, "yeni")

    def test_missing_scores_and_other_customer(self):
        request = start(self.batch)
        for row in self.batch["satirlar"][:3]:
            del row["skor_bilgisi"]
        self.assertEqual(handle(request)["durum"], "aday_yok")
        request.update(urun_id="demo-urun-001", musteri_id="other")
        self.assertEqual(handle(request)["durum"], "aday_yok")

    def test_order_and_improvement(self):
        a, b, c = list(preview_rows(self.batch, "b02-musteri", "b02-urun"))
        b["skor"] = c["skor"] = a["skor"]
        self.assertEqual(choose([c, b, a])["kupon_id"], a["kupon_id"])
        b["indirim_tutari"] -= 1
        self.assertEqual(choose([a, b, c])["kupon_id"], b["kupon_id"])
        self.assertFalse(better(b, a))
        self.assertFalse(better(dict(a, kombinasyon_id="d"), a))
        self.assertTrue(better(dict(a, kombinasyon_id="d", indirim_tutari=31), a))


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class OfferDatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        batch = read("examples/ornek_parti/gecerli.json")
        batch["parti_id"] = "test-b05"
        process([batch], DSN)
        cls.request = start(batch)

    def test_filters(self):
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            for change in (
                "UPDATE vtysp.kampanyalar SET aktif=false WHERE kampanya_id='b02-standart'",
                "UPDATE vtysp.kampanyalar SET butce=29 WHERE kampanya_id='b02-standart'",
                "UPDATE vtysp.kuponlar SET atanabilir=false WHERE kupon_id='kupon-b02-a'",
                "UPDATE vtysp.parti_satirlari SET gecerlilik_bitisi='2026-12-21 10:00+03' "
                "WHERE parti_id='test-b05' AND satir_anahtari='a'",
                "UPDATE vtysp.skorlar SET veri_kesimi='2026-12-22 00:00+03' "
                "WHERE parti_id='test-b05' AND satir_anahtari='a'",
                "UPDATE vtysp.skorlar SET skor_zamani='2026-12-22 00:00+03' "
                "WHERE parti_id='test-b05' AND satir_anahtari='a'",
            ):
                with self.subTest(change=change), conn.transaction(force_rollback=True):
                    conn.execute(change)
                    self.assertEqual(stored(conn, "ilk", self.request)["kupon_id"], "kupon-b02-b")
            with conn.transaction(force_rollback=True):
                first = stored(conn, "ilk", self.request)
                conn.execute("UPDATE vtysp.teklifler SET karar='kabul', karar_zamani=teklif_zamani "
                             "WHERE teklif_id=%s", (first["teklif_id"],))
                conn.execute("INSERT INTO vtysp.atamalar VALUES (%s,%s)", (first["teklif_id"], first["teklif_kesimi"]))
                self.assertEqual(stored(conn, "ilk", self.request)["kupon_id"], "kupon-b02-b")
                with self.assertRaises(OfferError):
                    stored(conn, "yeni", first)

    def test_request_without_prior_rejection(self):
        first = handle(dict(self.request, urun_id="demo-urun-001"), DSN)["teklif"]
        self.assertEqual(first["kupon_id"], "demo-kupon-344")
        self.assertEqual(act(first, "yeni", DSN)["durum"], "aday_yok")
        with self.assertRaises(OfferError):
            act(first, "yeni", DSN)
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT karar, yeni_teklif_istek_zamani IS NOT NULL
                FROM vtysp.teklifler WHERE teklif_id=%s
            """, (first["teklif_id"],)).fetchone(), ("ret", True))

    def test_concurrent_counter(self):
        first = handle(self.request, DSN)["teklif"]
        self.assertEqual(first["kupon_id"], "kupon-b02-a")
        act(first, "ret", DSN)

        def ask(_):
            try:
                return act(first, "yeni", DSN)["teklif"]["kupon_id"]
            except OfferError:
                return "closed"

        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(pool.map(ask, range(2)), ["kupon-b02-b", "closed"])
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT t.karar, t.yeni_teklif_istek_zamani IS NOT NULL, n.sira
                FROM vtysp.teklifler t JOIN vtysp.teklifler n ON n.onceki_teklif_id=t.teklif_id
                WHERE t.teklif_id=%s
            """, (first["teklif_id"],)).fetchall(), [("ret", True, 2)])
