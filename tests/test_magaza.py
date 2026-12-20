import os
import unittest
from urllib.parse import urlencode

from fastapi.testclient import TestClient
import psycopg

from autokdd import hesap
from panel.app import create_app
from panel.middleware import SlidingWindowRateLimiter


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class StorefrontTests(unittest.TestCase):
    def test_shared_offer_and_accepted_history(self):
        with psycopg.connect(DSN) as conn:
            hesap.upsert_account(conn, "magaza-test@kuponatolyesi.test", "test-sifre-1234", "personel")

        app = create_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        client = TestClient(app, raise_server_exceptions=False)
        login_res = client.post(
            "/giris", json={"kullanici_adi": "magaza-test@kuponatolyesi.test", "sifre": "test-sifre-1234"}
        )
        self.assertEqual(login_res.status_code, 200)
        csrf = client.cookies.get("kupon_csrf")
        self.assertTrue(csrf)

        def request(path, payload=None):
            if payload is not None:
                resp = client.post(path, json=payload, headers={"X-CSRF-Token": csrf})
            else:
                resp = client.get(path)
            self.assertEqual(resp.status_code, 200, resp.text)
            if "application/json" in resp.headers.get("content-type", ""):
                return resp.json()
            return resp.text

        batch = request("/autokdd/uret", {"tohum": 1})["partiler"][1]
        customer = batch["satirlar"][0]["musteri_id"]
        first = request(
            "/teklif",
            dict(islem="ilk", parti_id=batch["parti_id"], musteri_id=customer, urun_id="b02-urun"),
        )["teklif"]
        self.assertEqual(first["kupon_id"], "kupon-b02-a")
        request("/teklif", dict(islem="ret", teklif_id=first["teklif_id"]))
        second = request("/teklif", dict(islem="yeni", teklif_id=first["teklif_id"]))["teklif"]
        self.assertEqual(second["kupon_id"], "kupon-b02-b")
        offer_id = second["teklif_id"]
        for _ in range(2):
            result = request("/teklif", dict(islem="kabul", teklif_id=offer_id))
            self.assertEqual(result["durum"], "kabul_edildi")
        params = urlencode(dict(musteri=customer))
        self.assertIn("Kabul edilen teklifler", request("/?" + params))
        history = request("/musteri-atamalari?" + params)
        self.assertEqual(
            [(row["teklif_id"], row["parti_id"], row["puan"]) for row in history],
            [(offer_id, batch["parti_id"], 10)],
        )
        with psycopg.connect(DSN) as conn:
            counts = conn.execute(
                """
                SELECT (SELECT count(*) FROM vtysp.atamalar WHERE teklif_id=%s),
                       (SELECT count(*) FROM vtysp.oduller WHERE teklif_id=%s)
                """,
                (offer_id, offer_id),
            ).fetchone()
        self.assertEqual(counts, (1, 1))
