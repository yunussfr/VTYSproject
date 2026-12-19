import json
import os
import unittest
from http.server import ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import psycopg

from autokdd.hesap import issue_session
from panel.__main__ import Handler


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class StorefrontTests(unittest.TestCase):
    def test_shared_offer_and_accepted_history(self):
        self.enterContext(patch("panel.__main__.DSN", DSN))
        server = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join, 5)
        self.addCleanup(server.shutdown)
        origin = f"http://127.0.0.1:{server.server_port}"
        cookie = "kupon_oturum=" + issue_session({"kullanici_adi": "test", "rol": "personel"})

        def request(path, payload=None):
            data = json.dumps(payload).encode() if payload is not None else None
            req = Request(origin + path, data, {"Content-Type": "application/json", "Cookie": cookie})
            with urlopen(req, timeout=5) as response:
                if response.headers.get_content_type() == "application/json":
                    return json.load(response)
                return response.read().decode()

        batch = request("/autokdd/uret", {"tohum": 1})["partiler"][1]
        customer = batch["satirlar"][0]["musteri_id"]
        first = request("/teklif", dict(islem="ilk", parti_id=batch["parti_id"],
                                       musteri_id=customer, urun_id="b02-urun"))["teklif"]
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
        self.assertEqual([(row["teklif_id"], row["parti_id"], row["puan"]) for row in history],
                         [(offer_id, batch["parti_id"], 10)])
        with psycopg.connect(DSN) as conn:
            counts = conn.execute("""
                SELECT (SELECT count(*) FROM vtysp.atamalar WHERE teklif_id=%s),
                       (SELECT count(*) FROM vtysp.oduller WHERE teklif_id=%s)
            """, (offer_id, offer_id)).fetchone()
        self.assertEqual(counts, (1, 1))
