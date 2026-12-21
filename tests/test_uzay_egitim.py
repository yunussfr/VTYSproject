from importlib.util import find_spec
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg

from autokdd.hesap import upsert_account
from autokdd.uzay import customer_space
from panel.app import create_app


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN and find_spec("sklearn"), "Ayrı test veritabanı ve eğitim imajı gerekli")
class BehaviorTrainingTests(unittest.TestCase):
    def setUp(self):
        suffix = uuid4().hex
        self.customers = [f"egitim-{suffix}-{index}" for index in range(4)]
        self.email = f"egitim-{suffix}@ornek.test"
        with psycopg.connect(DSN) as conn:
            for customer in self.customers[:3]:
                conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s)", (customer,))
            upsert_account(conn, self.email, "test-sifre-1234", "personel")
        self.add_events(self.customers[0], 2, 0, 0)
        self.add_events(self.customers[1], 8, 4, 0)
        self.add_events(self.customers[2], 20, 10, 4)

    def add_events(self, customer, views, cart_additions, orders):
        with psycopg.connect(DSN) as conn:
            for kind, count, amount in (
                ("urun_goruntuleme", views, None),
                ("sepete_ekle", cart_additions, None),
                ("siparis_ver", orders, 100),
            ):
                conn.execute("""
                    INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu, siparis_tutari)
                    SELECT %s, 'demo-urun-001', %s, %s FROM generate_series(1, %s::integer)
                """, (customer, kind, amount, count))

    def campaign_cluster(self, customer):
        with psycopg.connect(DSN) as conn:
            return conn.execute("SELECT vtysp.musteri_kumesi(%s)", (customer,)).fetchone()[0]

    def test_retraining_publishes_changed_centers_and_preserves_coupon_cluster(self):
        from autokdd import uzay_egitim

        initial_campaign_cluster = self.campaign_cluster(self.customers[0])
        first = uzay_egitim.train_once(DSN)
        self.assertEqual(first["durum"], "egitildi")
        initial_map = customer_space(DSN, behavior=True)
        self.assertEqual(initial_map["egitim"]["kosu_id"], first["kosu_id"])
        self.assertEqual(uzay_egitim.train_once(DSN)["durum"], "veri_degismedi")

        with psycopg.connect(DSN) as conn:
            conn.execute("SELECT pg_advisory_xact_lock(8042027)")
            self.assertEqual(uzay_egitim.train_once(DSN)["durum"], "egitim_suruyor")
            conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s)", (self.customers[3],))
        self.add_events(self.customers[0], 50, 15, 2)
        self.add_events(self.customers[3], 8, 0, 0)

        fit = uzay_egitim._fit_space

        def fit_with_duplicate(rows):
            nodes, *result = fit(rows)
            return nodes + nodes[:1], *result

        with patch.object(uzay_egitim, "_fit_space", side_effect=fit_with_duplicate):
            with self.assertRaises(psycopg.errors.UniqueViolation):
                uzay_egitim.train_once(DSN)
        self.assertEqual(customer_space(DSN, behavior=True), dict(initial_map, toplam_musteri=initial_map["toplam_musteri"] + 1))

        second = uzay_egitim.train_once(DSN)
        self.assertEqual(second["durum"], "egitildi")
        self.assertGreater(second["kosu_id"], first["kosu_id"])
        self.assertEqual(second["musteri_sayisi"], first["musteri_sayisi"] + 1)
        self.assertEqual(self.campaign_cluster(self.customers[0]), initial_campaign_cluster)

        with TestClient(create_app(dsn_override=DSN)) as client:
            self.assertEqual(client.get("/musteri-uzayi?gorunum=davranis").status_code, 401)
            login = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "test-sifre-1234"})
            self.assertEqual(login.status_code, 200)
            response = client.get("/musteri-uzayi", params={"gorunum": "davranis", "secili": self.customers[3]})
            self.assertEqual(response.status_code, 200)
            data = response.json()
            self.assertEqual(data["egitim"]["kosu_id"], second["kosu_id"])
            self.assertEqual(data["egitim"]["onceki_kosu_id"], first["kosu_id"])
            self.assertGreater(data["egitim"]["ortalama_merkez_kaymasi"], 0.0)
            self.assertEqual(data["filtre_toplam"], second["musteri_sayisi"])
            self.assertNotEqual(data["egitim"]["merkezler"], initial_map["egitim"]["merkezler"])
            self.assertEqual(data["dugumler"][0]["id"], self.customers[3])
            self.assertTrue(data["dugumler"][0]["segment"].startswith("Küme"))
            self.assertNotIn("egitim", client.get("/musteri-uzayi").json())
