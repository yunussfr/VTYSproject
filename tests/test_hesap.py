"""Hesaplar ve yetki sınırları: panel personeli, vitrin müşterisi ve mağaza anahtarı."""
import json
import os
import time
import unittest
from http.server import ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import psycopg

from autokdd import hesap
from panel.__main__ import Handler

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
        self.enterContext(patch("panel.__main__.DSN", DSN))
        server = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.origin = f"http://127.0.0.1:{server.server_port}"

    def call(self, path, body=None, **headers):
        data = json.dumps(body).encode() if body is not None else None
        if data:
            headers["Content-Type"] = "application/json"
        try:
            with urlopen(Request(self.origin + path, data, headers), timeout=5) as response:
                return response.status, response.headers, response.read()
        except HTTPError as error:
            return error.code, error.headers, error.read()

    def test_panel_requires_staff_login(self):
        status, _, page = self.call("/")  # urllib 303 yönlendirmesini izler
        self.assertEqual(status, 200)
        self.assertIn("Personel girişi", page.decode())
        self.assertNotIn("space-canvas", page.decode())
        self.assertEqual(self.call("/musteriler")[0], 401)
        self.assertEqual(self.call("/giris", {"kullanici_adi": "personel@test.local", "sifre": "yanlış"})[0], 401)
        status, headers, _ = self.call("/giris", {"kullanici_adi": "Personel@Test.Local", "sifre": "personel-sifre"})
        self.assertEqual(status, 200)
        cookie = headers["Set-Cookie"].split(";")[0]
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertEqual(self.call("/musteriler", Cookie=cookie)[0], 200)

    def test_store_key_is_limited_to_its_customer(self):
        own = {"Authorization": STORE, "X-Musteri-Kimligi": "test-a"}
        self.assertEqual(self.call("/musteri-profil?musteri=test-a", **own)[0], 200)
        self.assertEqual(self.call("/musteri-profil?musteri=test-b", **own)[0], 403)
        self.assertEqual(self.call("/musteriler", **own)[0], 403, "panel uçları mağazaya kapalı")
        self.assertEqual(self.call("/kabul-edilen-kume-teklifleri", **own)[0], 403)
        self.assertEqual(self.call("/vitrin-sepet?musteri=test-a", **own)[0], 200)
        self.assertEqual(self.call("/vitrin-sepet?musteri=test-b", **own)[0], 403)
        self.assertEqual(self.call("/vitrin-siparisleri?musteri=test-b", **own)[0], 403)
        self.assertEqual(self.call("/vitrin-sepetten-cikar", {"musteri_id": "test-b", "urun_id": "b02-urun"}, **own)[0], 403)
        self.assertEqual(self.call("/musteri-profil?musteri=test-a", Authorization="Bearer vitrin-test.yanlis",
                                   **{"X-Musteri-Kimligi": "test-a"})[0], 401)
        event = {"musteri_id": "test-b", "olay_turu": "urun_goruntuleme", "urun_id": "b02-urun"}
        self.assertEqual(self.call("/vitrin-olay", event, **own)[0], 403)
        self.assertEqual(self.call("/vitrin-olay", dict(event, musteri_id="test-a"), **own)[0], 200)
        self.assertEqual(self.call("/urunler?limit=2", Authorization=STORE)[0], 200, "katalog müşterisiz gezilebilir")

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
