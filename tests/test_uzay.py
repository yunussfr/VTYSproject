import os
import unittest

from fastapi.testclient import TestClient
import psycopg

from autokdd import hesap
from autokdd.uzay import (
    _average_center_shift,
    customer_space,
    generate_synthetic_space,
    seed_customer_space,
)
from panel.app import create_app
from panel.middleware import SlidingWindowRateLimiter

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

    def test_average_center_shift_matches_permuted_clusters(self):
        previous = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [2.0, 0.0, 0.0]]
        permuted_same = [[2.0, 0.0, 0.0], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0]]
        self.assertAlmostEqual(_average_center_shift(permuted_same, previous), 0.0)

        shifted = [[2.3, 0.0, 0.0], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0]]
        self.assertAlmostEqual(_average_center_shift(shifted, previous), 0.1)

    def test_empty_space_includes_filter_total_and_behavior_metadata(self):
        demo = customer_space("")
        self.assertEqual(demo["filtre_toplam"], 0)
        self.assertNotIn("egitim", demo)

        behavior = customer_space("", behavior=True)
        self.assertEqual(behavior["filtre_toplam"], 0)
        self.assertIsNone(behavior["egitim"])
        self.assertEqual([c["ad"] for c in behavior["kumeler"]], ["Küme 1", "Küme 2", "Küme 3"])


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class SpaceDatabaseTests(unittest.TestCase):
    def test_seed_and_http_endpoint(self):
        seeded = seed_customer_space(DSN, limit=60, seed=42)
        self.assertGreater(seeded["musteri_sayisi"], 0)
        self.assertGreaterEqual(seeded["bag_sayisi"], 0)

        data = customer_space(DSN, limit=30, min_weight=0.60, selected="demo-musteri-001")
        self.assertGreaterEqual(data["toplam_musteri"], data["uzay_toplam"])
        self.assertGreater(len(data["dugumler"]), 0)

        with psycopg.connect(DSN) as conn:
            hesap.upsert_account(conn, "uzay-test@kuponatolyesi.test", "test-sifre-1234", "personel")

        app = create_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        client = TestClient(app, raise_server_exceptions=False)
        self.assertEqual(
            client.post("/giris", json={"kullanici_adi": "uzay-test@kuponatolyesi.test", "sifre": "test-sifre-1234"}).status_code,
            200,
        )

        resp = client.get("/musteri-uzayi?limit=25&min_weight=0.60")
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertIn("dugumler", payload)
        self.assertIn("baglar", payload)

        page = client.get("/")
        self.assertEqual(page.status_code, 200)
        html = page.text
        self.assertIn('id="space-canvas"', html)
        self.assertIn("3B harita", html)
        self.assertIn("Liste</button>", html)
        self.assertNotIn("2D Liste", html)
