import json
import os
import unittest
from http.server import ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch
from urllib.request import Request, urlopen

from autokdd.uzay import customer_space, generate_synthetic_space, seed_customer_space
from autokdd.hesap import issue_session
from panel.__main__ import Handler

DSN = os.environ.get("VTYS_TEST_DSN")


class SyntheticSpaceTests(unittest.TestCase):
    def test_generate_synthetic_space_clusters_and_weights(self):
        customers = ["demo-musteri-001", "dmbgn-1002", "b02-musteri"] + [
            f"dmbgn-{i}" for i in range(1, 31)
        ]
        nodes, edges = generate_synthetic_space(customers, seed=42)
        self.assertEqual(len(nodes), len(customers))
        self.assertEqual({node["cluster_id"] for node in nodes}, {0, 1, 2})
        self.assertTrue(all(0.0 <= node["uniqueness_score"] <= 1.0 for node in nodes))
        self.assertTrue(len(edges) >= len(customers))
        for src, dst, weight in edges:
            self.assertLess(src, dst)
            self.assertGreaterEqual(weight, 0.60)
            self.assertLessEqual(weight, 0.99)
        hero = next(node for node in nodes if node["musteri_id"] == "demo-musteri-001")
        self.assertEqual(hero["segment_adi"], "Premium")
        self.assertEqual(hero["uniqueness_score"], 0.94)


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class SpaceDatabaseTests(unittest.TestCase):
    def test_seed_and_http_endpoint(self):
        seeded = seed_customer_space(DSN, limit=60, seed=42)
        self.assertGreater(seeded["musteri_sayisi"], 0)
        self.assertGreaterEqual(seeded["bag_sayisi"], 0)

        data = customer_space(DSN, limit=30, min_weight=0.60, selected="demo-musteri-001")
        self.assertGreaterEqual(data["toplam_musteri"], data["uzay_toplam"])
        self.assertGreater(len(data["dugumler"]), 0)

        self.enterContext(patch("panel.__main__.DSN", DSN))
        server = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join, 5)
        self.addCleanup(server.shutdown)
        origin = f"http://127.0.0.1:{server.server_port}"
        cookie = {"Cookie": "kupon_oturum=" + issue_session({"kullanici_adi": "test", "rol": "personel"})}

        with urlopen(Request(origin + "/musteri-uzayi?limit=25&min_weight=0.60", headers=cookie), timeout=5) as resp:
            payload = json.load(resp)
        self.assertIn("dugumler", payload)
        self.assertIn("baglar", payload)
        with urlopen(Request(origin + "/", headers=cookie), timeout=5) as resp:
            html = resp.read().decode("utf-8")
        self.assertIn('id="space-canvas"', html)
        self.assertIn("3B harita", html)
        self.assertIn("Liste</button>", html)
        self.assertNotIn("2D Liste", html)
