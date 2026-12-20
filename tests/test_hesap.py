"""Hesaplar ve yetki sınırları: panel personeli, vitrin müşterisi, mağaza anahtarı ve iptal edilebilir oturumlar."""
import json
import os
import time
import unittest

from fastapi.testclient import TestClient
import psycopg

from autokdd import hesap
from panel.app import create_app
from panel.middleware import SlidingWindowRateLimiter

DSN = os.environ.get("VTYS_TEST_DSN")
STORE = "Bearer vitrin-test.anahtar-123456"


class SessionTests(unittest.TestCase):
    def test_password_hash_round_trip(self):
        stored = hesap.hash_password("doğru şifre")
        self.assertTrue(stored.startswith("scrypt$"))
        self.assertTrue(hesap.check_password("doğru şifre", stored))
        self.assertFalse(hesap.check_password("yanlış", stored))
        self.assertNotEqual(stored, hesap.hash_password("doğru şifre"), "her özetin tuzu farklı olmalı")

    def test_session_is_signed_scoped_and_expires(self):
        account = {"kullanici_adi": "a@b.c", "rol": "musteri", "musteri_id": "dmbgn-1"}
        token = hesap.issue_session(account, scope="vitrin")
        self.assertEqual(hesap.read_session(token, scope="vitrin")["musteri_id"], "dmbgn-1")
        self.assertIsNone(hesap.read_session(token), "vitrin çerezi panelde geçmemeli")
        body, signature = token.split(".")
        forged = hesap._b64(json.dumps({"k": "a@b.c", "r": "personel", "e": int(time.time()) + 99}).encode())
        self.assertIsNone(hesap.read_session(forged + "." + signature, scope="vitrin"))
        self.assertIsNone(hesap.read_session(hesap.issue_session(account, seconds=-1, scope="vitrin"), scope="vitrin"))


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class AccessTests(unittest.TestCase):
    def setUp(self):
        hesap._key_cache.clear()
        with psycopg.connect(DSN) as conn:
            conn.execute("DELETE FROM vtysp.hesaplar")
            for customer in ("test-a", "test-b"):
                conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING", (customer,))
            hesap.upsert_account(conn, "vitrin-test", "anahtar-123456", "magaza")
            hesap.upsert_account(conn, "personel@test.local", "personel-sifre", "personel")
        app = create_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        self.client = TestClient(app, raise_server_exceptions=False)

    def test_panel_requires_staff_login(self):
        resp = self.client.get("/", follow_redirects=True)
        self.assertEqual(resp.status_code, 200)
        self.assertIn("Personel girişi", resp.text)
        self.assertNotIn("space-canvas", resp.text)
        self.assertEqual(self.client.get("/musteriler").status_code, 401)
        self.assertEqual(
            self.client.post("/giris", json={"kullanici_adi": "personel@test.local", "sifre": "yanlış"}).status_code,
            401,
        )
        login_resp = self.client.post(
            "/giris", json={"kullanici_adi": "Personel@Test.Local", "sifre": "personel-sifre"}
        )
        self.assertEqual(login_resp.status_code, 200)
        set_cookies = login_resp.headers.get_list("set-cookie")
        self.assertTrue(any("kupon_oturum=" in c and "HttpOnly" in c for c in set_cookies))
        self.assertTrue(any("kupon_csrf=" in c for c in set_cookies))
        self.assertEqual(self.client.get("/musteriler").status_code, 200)

    def test_store_key_is_limited_to_its_customer(self):
        own = {"Authorization": STORE, "X-Musteri-Kimligi": "test-a"}
        self.assertEqual(self.client.get("/musteri-profil?musteri=test-a", headers=own).status_code, 200)
        self.assertEqual(self.client.get("/musteri-profil?musteri=test-b", headers=own).status_code, 403)
        self.assertEqual(self.client.get("/musteriler", headers=own).status_code, 403, "panel uçları mağazaya kapalı")
        self.assertEqual(self.client.get("/kabul-edilen-kume-teklifleri", headers=own).status_code, 403)
        self.assertEqual(self.client.get("/kupon-gecmisi", headers=own).status_code, 403)
        self.assertEqual(self.client.post("/kuponlar/hazirla?urun=x&kume=0", headers=own).status_code, 403)
        self.assertEqual(self.client.get("/vitrin-sepet?musteri=test-a", headers=own).status_code, 200)
        self.assertEqual(self.client.get("/vitrin-sepet?musteri=test-b", headers=own).status_code, 403)
        self.assertEqual(self.client.get("/vitrin-siparisleri?musteri=test-b", headers=own).status_code, 403)
        self.assertEqual(
            self.client.post("/vitrin-sepetten-cikar", json={"musteri_id": "test-b", "urun_id": "b02-urun"}, headers=own).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                "/musteri-profil?musteri=test-a",
                headers={"Authorization": "Bearer vitrin-test.yanlis", "X-Musteri-Kimligi": "test-a"},
            ).status_code,
            401,
        )
        event = {"musteri_id": "test-b", "olay_turu": "urun_goruntuleme", "urun_id": "b02-urun"}
        self.assertEqual(self.client.post("/vitrin-olay", json=event, headers=own).status_code, 403)
        self.assertEqual(
            self.client.post("/vitrin-olay", json=dict(event, musteri_id="test-a"), headers=own).status_code, 200
        )
        self.assertEqual(
            self.client.get("/urunler?limit=2", headers={"Authorization": STORE}).status_code,
            200,
            "katalog müşterisiz gezilebilir",
        )

    def test_activation_and_registration(self):
        account = hesap.activate_customer(DSN, "test-a", "Ayse@Ornek.Test", "uzun-sifre")
        self.assertEqual((account["kullanici_adi"], account["musteri_id"]), ("ayse@ornek.test", "test-a"))
        with self.assertRaises(hesap.AccountError):
            hesap.activate_customer(DSN, "test-a", "baska@ornek.test", "uzun-sifre")
        with self.assertRaises(hesap.AccountError):
            hesap.activate_customer(DSN, "olmayan", "yok@ornek.test", "uzun-sifre")
        with self.assertRaises(hesap.AccountError):
            hesap.register_customer(DSN, "Ayşe Yılmaz", "ayse@ornek.test", "uzun-sifre")
        with self.assertRaises(hesap.AccountError):
            hesap.register_customer(DSN, "Kısa Şifre", "k@ornek.test", "123")
        new = hesap.register_customer(DSN, "Yeni Üye", "yeni@ornek.test", "uzun-sifre")
        self.assertTrue(new["musteri_id"].startswith("web-"))
        self.assertEqual(new["ad_soyad"], "Yeni Üye")
        self.assertEqual(hesap.authenticate(DSN, "yeni@ornek.test", "uzun-sifre")["musteri_id"], new["musteri_id"])
        self.assertIsNone(hesap.authenticate(DSN, "yeni@ornek.test", "uzun-sifre", roles=("personel",)))


if __name__ == "__main__":
    unittest.main()
