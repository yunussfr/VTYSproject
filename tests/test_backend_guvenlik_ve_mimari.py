"""Yeni FastAPI backend mimarisi, bağlantı havuzu, güvenlik, fiyat doğrulama ve saf Python model testleri."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg

from autokdd import db, hesap
from autokdd.demo import process
from autokdd.teklif import handle
from autokdd.uretici import generate
from autokdd.vitrin import StorefrontEventError, record_event
from model_worker import __main__ as model_worker_main
from panel.app import create_app as create_panel_app
from panel.middleware import SlidingWindowRateLimiter

DSN = os.environ.get("VTYS_TEST_DSN")
ROOT = Path(__file__).resolve().parents[1]


class SecretAndPurePythonModelTests(unittest.TestCase):
    def test_production_rejects_missing_or_default_secrets(self):
        with patch.dict(os.environ, {"VTYS_ENV": "production"}, clear=False):
            os.environ.pop("VTYS_OTURUM_SIRRI", None)
            with self.assertRaises(RuntimeError):
                hesap.secret("panel")
        with patch.dict(
            os.environ,
            {"VTYS_ENV": "production", "VTYS_OTURUM_SIRRI": "local-demo-only-oturum"},
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                hesap.secret("panel")
        with patch.dict(
            os.environ,
            {
                "VTYS_ENV": "production",
                "VTYS_OTURUM_SIRRI": "x9K!mP2$vL8qR4wZ7nB5cF1hJ6tY3uA0",
                "VTYS_MAGAZA_ANAHTARI": "m3N!pQ8$wK2rT5vX9zC4bG7hL1sD6yF0",
            },
            clear=False,
        ):
            hesap.validate_runtime_secrets("panel")

    def test_model_worker_is_pure_python_without_notebook_exec(self):
        import ast

        for rel in ("model_worker/inference.py", "model_worker/__main__.py"):
            source = (ROOT / rel).read_text(encoding="utf-8")
            tree = ast.parse(source)
            exec_calls = [
                node for node in ast.walk(tree)
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "exec"
            ]
            self.assertEqual(exec_calls, [], f"{rel} içinde exec() çağrısı olmamalı")
            self.assertNotIn("kupon_kullanim_skoru.ipynb", source)
            self.assertNotIn("ThreadingHTTPServer", source)

        class StubModel:
            def score(self, sessions):
                return {"model_kosu_id": model_worker_main.RUN, "skor_zamani": "2026-01-01T00:00:00Z", "tahminler": []}

            def score_live(self, data):
                return {"model_kosu_id": model_worker_main.RUN, "skor_zamani": "2026-01-01T00:00:00Z", "tahminler": []}

        client = TestClient(model_worker_main.create_app(model_instance=StubModel()))
        self.assertEqual(client.get("/durum").json(), {"hazir": True, "model": model_worker_main.RUN})
        self.assertEqual(client.get("/docs").status_code, 200)
        self.assertEqual(client.post("/tahmin", json={"oturumlar": ["s1"]}).status_code, 200)
        self.assertEqual(client.post("/tahmin", json={"gecersiz": 1}).status_code, 400)


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class BackendSecurityAndArchitectureTests(unittest.TestCase):
    def setUp(self):
        self.email = f"sec-{uuid4().hex[:8]}@kuponatolyesi.test"
        with db.connect(DSN) as conn:
            hesap.upsert_account(conn, self.email, "ilk-sifre-9876", "personel")

    def tearDown(self):
        with db.connect(DSN) as conn:
            conn.execute("DELETE FROM vtysp.hesaplar WHERE kullanici_adi=%s", (self.email,))

    def test_connection_pool_reuses_connections_under_concurrency(self):
        pool = db.get_pool(DSN)
        before_requests = pool.get_stats().get("requests_num", 0)

        def run_query(_i):
            with db.connect(DSN) as conn:
                return conn.execute("SELECT 1").fetchone()[0]

        with ThreadPoolExecutor(max_workers=12) as ex:
            results = list(ex.map(run_query, range(30)))
        self.assertEqual(results, [1] * 30)
        stats = db.pool_stats(DSN)
        self.assertGreaterEqual(stats["requests_num"] - before_requests, 30)
        self.assertLessEqual(stats["pool_size"], pool.max_size)

    def test_openapi_security_headers_request_id_and_error_logging(self):
        app = create_panel_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        client = TestClient(app, raise_server_exceptions=False)

        docs = client.get("/docs")
        self.assertEqual(docs.status_code, 200)
        schema = client.get("/openapi.json")
        self.assertEqual(schema.status_code, 200)
        paths = schema.json()["paths"]
        self.assertTrue({"/giris", "/urunler", "/teklif", "/vitrin-olay", "/durum"}.issubset(paths))

        status = client.get("/durum")
        self.assertEqual(status.status_code, 200)
        self.assertTrue(status.headers.get("x-request-id"))
        self.assertEqual(status.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(status.headers.get("x-frame-options"), "DENY")
        self.assertEqual(status.headers.get("referrer-policy"), "same-origin")
        self.assertEqual(status.headers.get("cache-control"), "no-store")
        self.assertIn("havuz", status.json())

        # DB hatası sessizce yutulmaz; vtys.panel logger'ına loglanır ve 503 döner.
        client.post("/giris", json={"kullanici_adi": self.email, "sifre": "ilk-sifre-9876"})
        with patch("panel.routers.storefront.customer_page", side_effect=psycopg.OperationalError("simule db hatasi")):
            with self.assertLogs("vtys.panel", level="ERROR") as logs:
                err_resp = client.get("/musteriler")
        self.assertEqual(err_resp.status_code, 503)
        self.assertTrue(any("PostgreSQL hatası" in line for line in logs.output))

    def test_rate_limiting_blocks_brute_force_login(self):
        app = create_panel_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=50, login_per_min=3),
            dsn_override=DSN,
        )
        client = TestClient(app, raise_server_exceptions=False)
        for _ in range(3):
            r = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "yanlis"})
            self.assertEqual(r.status_code, 401)
        blocked = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "yanlis"})
        self.assertEqual(blocked.status_code, 429)
        self.assertTrue(blocked.headers.get("retry-after"))

    def test_csrf_required_and_sessions_revoked_on_logout_password_change_and_delete(self):
        app = create_panel_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        client = TestClient(app, raise_server_exceptions=False)

        # 1. Giriş ve CSRF zorunluluğu
        r1 = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "ilk-sifre-9876"})
        self.assertEqual(r1.status_code, 200)
        cookie1 = client.cookies.get("kupon_oturum")
        csrf1 = client.cookies.get("kupon_csrf")
        self.assertTrue(cookie1 and csrf1)
        # CSRF başlığı olmadan POST reddedilir (403)
        self.assertEqual(client.post("/autokdd/uret", json={"tohum": 1}).status_code, 403)
        # Yanlış CSRF başlığı reddedilir (403)
        self.assertEqual(
            client.post("/autokdd/uret", json={"tohum": 1}, headers={"X-CSRF-Token": "sahte"}).status_code, 403
        )
        # Doğru CSRF başlığı kabul edilir (200)
        self.assertEqual(
            client.post("/autokdd/uret", json={"tohum": 1}, headers={"X-CSRF-Token": csrf1}).status_code, 200
        )

        # 2. Çıkış çerezi veritabanında anında iptal eder (eski çerez tekrar kullanılamaz)
        self.assertEqual(client.post("/cikis", json={}, headers={"X-CSRF-Token": csrf1}).status_code, 200)
        self.assertEqual(client.get("/musteriler", cookies={"kupon_oturum": cookie1}).status_code, 401)

        # 3. Şifre değişimi mevcut oturum çerezini anında geçersiz kılar
        r2 = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "ilk-sifre-9876"})
        self.assertEqual(r2.status_code, 200)
        cookie2 = client.cookies.get("kupon_oturum")
        self.assertEqual(client.get("/musteriler", cookies={"kupon_oturum": cookie2}).status_code, 200)
        with db.connect(DSN) as conn:
            hesap.upsert_account(conn, self.email, "yeni-sifre-5432", "personel")
        self.assertEqual(client.get("/musteriler", cookies={"kupon_oturum": cookie2}).status_code, 401)

        # 4. Hesap silinince mevcut çerez anında geçersiz olur (ON DELETE CASCADE)
        r3 = client.post("/giris", json={"kullanici_adi": self.email, "sifre": "yeni-sifre-5432"})
        self.assertEqual(r3.status_code, 200)
        cookie3 = client.cookies.get("kupon_oturum")
        self.assertEqual(client.get("/musteriler", cookies={"kupon_oturum": cookie3}).status_code, 200)
        with db.connect(DSN) as conn:
            conn.execute("DELETE FROM vtysp.hesaplar WHERE kullanici_adi=%s", (self.email,))
        self.assertEqual(client.get("/musteriler", cookies={"kupon_oturum": cookie3}).status_code, 401)

    def test_price_manipulation_is_impossible_and_coupon_min_uses_db_price(self):
        with db.connect(DSN) as conn:
            unit_price = Decimal(
                conn.execute("SELECT birim_fiyat FROM vtysp.urunler WHERE urun_id='b02-urun'").fetchone()[0]
            ).quantize(Decimal("0.01"))

        batches = generate(7)
        process(batches, DSN)
        batch = batches[1]
        customer = batch["satirlar"][0]["musteri_id"]
        offer = handle(
            {"islem": "ilk", "parti_id": batch["parti_id"], "musteri_id": customer, "urun_id": "b02-urun"},
            DSN,
        )["teklif"]
        handle({"islem": "kabul", "teklif_id": offer["teklif_id"]}, DSN)

        # Saldırgan 0.01 TL gönderse bile sunucu DB birim_fiyat * 2 hesaplar
        res = record_event(
            DSN,
            {
                "musteri_id": customer,
                "urun_id": "b02-urun",
                "olay_turu": "siparis_ver",
                "adet": 2,
                "siparis_tutari": 0.01,
            },
        )
        self.assertEqual(res["siparis_tutari"], str((unit_price * 2).quantize(Decimal("0.01"))))

        # Saldırgan minimum sepet tutarını aşmak için sahte siparis_tutari=999999 gönderse de
        # gerçek DB tutarı (birim_fiyat * 1) kupon alt sınırının altındaysa reddedilir!
        min_spend = Decimal(offer["minimum_sepet_tutari"])
        if unit_price < min_spend:
            with self.assertRaises(StorefrontEventError):
                record_event(
                    DSN,
                    {
                        "musteri_id": customer,
                        "urun_id": "b02-urun",
                        "olay_turu": "siparis_ver",
                        "adet": 1,
                        "siparis_tutari": 999999,
                        "teklif_id": offer["teklif_id"],
                        "indirimli": True,
                    },
                )


if __name__ == "__main__":
    unittest.main()
