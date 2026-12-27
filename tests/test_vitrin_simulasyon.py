"""Yönetici vitrin simülasyonu, oturum bazlı profil geçmişi, JSON yükleme ve canlı DMBGN puanlama testleri."""
from decimal import Decimal
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
import psycopg
from psycopg.rows import dict_row

from autokdd import hesap
from autokdd.dmbgn_teklif import model_status
from panel.app import create_app as create_panel_app
from panel.middleware import SlidingWindowRateLimiter
from vitrin.app import create_app as create_vitrin_app

DSN = os.environ.get("VTYS_TEST_DSN")


class _SyncASGITransport(httpx.BaseTransport):
    """Testlerde vitrin httpx.Client -> panel FastAPI ASGI köprüsü (gerçek port açmadan)."""

    def __init__(self, asgi_app):
        self._client = TestClient(asgi_app, raise_server_exceptions=False)

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        resp = self._client.request(
            request.method,
            str(request.url.raw_path.decode("ascii")),
            content=request.content,
            headers=dict(request.headers),
        )
        return httpx.Response(
            status_code=resp.status_code,
            headers=resp.headers,
            content=resp.content,
            request=request,
        )

    def close(self) -> None:
        self._client.close()


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class VitrinSimulationTests(unittest.TestCase):
    def setUp(self):
        hesap._key_cache.clear()
        with psycopg.connect(DSN) as conn:
            conn.execute(
                "DELETE FROM vtysp.hesaplar WHERE kullanici_adi IN ('admin1@ornek.test','admin2@ornek.test','vitrin','musteri@test.local')"
            )
            for cid in ("dmbgn-6777", "dmbgn-3912", "demo-musteri-001"):
                conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING", (cid,))
            hesap.upsert_account(conn, "vitrin", "local-demo-only-vitrin", "magaza")
            hesap.upsert_account(conn, "admin1@ornek.test", "1234", "personel")
            hesap.upsert_account(conn, "admin2@ornek.test", "1234", "personel")
            hesap.upsert_account(conn, "musteri@test.local", "1234", "musteri", "dmbgn-6777")

        self.enterContext(patch("vitrin.__main__.STORE_NAME", "vitrin"))
        self.enterContext(patch("vitrin.__main__.STORE_KEY", "local-demo-only-vitrin"))

        self.panel_app = create_panel_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
        )
        self.vitrin_app = create_vitrin_app(
            rate_limiter=SlidingWindowRateLimiter(general_per_min=0, login_per_min=0),
            dsn_override=DSN,
            kupon_url_override="http://panel.local",
            http_transport=_SyncASGITransport(self.panel_app),
        )
        self.client = TestClient(self.vitrin_app, raise_server_exceptions=False)

    def call(self, path, body=None, cookies=None):
        headers = {}
        if cookies is not None:
            csrf = cookies.get("vitrin_csrf")
            if body is not None and csrf:
                headers["X-CSRF-Token"] = csrf
        if body is not None:
            resp = self.client.post(path, json=body, headers=headers, cookies=cookies)
        else:
            resp = self.client.get(path, headers=headers, cookies=cookies)
        try:
            parsed = resp.json()
        except ValueError:
            parsed = {"raw": resp.text}
        return resp.status_code, resp.headers, parsed, dict(resp.cookies)

    def test_admin_only_login_blocks_customers_and_old_activation(self):
        # Girişsiz katalog ve profil çağrıları reddedilir
        self.assertEqual(self.call("/urunler")[0], 401)
        self.assertEqual(self.call("/oturum")[0], 401)
        # Eski herkese açık etkinleştirme ve kayıt uçları kaldırıldı
        self.assertEqual(self.call("/etkinlestir", {"musteri_no": "6777", "eposta": "a@b", "sifre": "1234"})[0], 404)
        self.assertEqual(self.call("/kayit", {"ad_soyad": "Test", "eposta": "a@b", "sifre": "1234"})[0], 404)
        # @ olmayan e-posta reddedilir
        self.assertEqual(self.call("/giris", {"eposta": "admin1", "sifre": "1234"})[0], 400)
        # Müşteri rolü vitrine giremez
        self.assertEqual(self.call("/giris", {"eposta": "musteri@test.local", "sifre": "1234"})[0], 401)
        # İki örnek admin giriş yapabilir
        for admin_email, expected_default in (("admin1@ornek.test", "dmbgn-6777"), ("admin2@ornek.test", "dmbgn-3912")):
            self.client.cookies.clear()
            status, _, data, cookies = self.call("/giris", {"eposta": admin_email, "sifre": "1234"})
            self.assertEqual(status, 200)
            self.assertEqual(data["musteri_id"], expected_default)
            self.assertTrue(data["oturum_id"])
            self.assertTrue(cookies.get("vitrin_csrf"))
            # Çıkış oturumu kapatır
            self.assertEqual(self.call("/cikis", {}, cookies=cookies)[0], 200)
            self.assertEqual(self.call("/oturum", cookies=cookies)[0], 401)

    def test_simulation_session_profile_history_json_upload_and_live_scoring(self):
        self.client.cookies.clear()
        status, _, first, cookies = self.call("/giris", {"eposta": "admin1@ornek.test", "sifre": "1234"})
        self.assertEqual(status, 200)
        first_session = first["oturum_id"]

        # Yeni simülasyon müşterisi oluştur -> önceki oturum kapanır, yeni oturum açılır
        status, _, sim, new_cookies = self.call(
            "/simulasyon",
            {
                "ad_soyad": "Simülasyon Test Müşterisi",
                "eposta": "sim@test",
                "cinsiyet": "0",
                "yas_seviyesi": 3,
                "alisveris_seviyesi": 5,
            },
            cookies=cookies,
        )
        self.assertEqual(status, 200)
        cookies.update(new_cookies)
        customer = sim["musteri_id"]
        second_session = sim["oturum_id"]
        self.assertNotEqual(first_session, second_session)

        # Profili oturum içinde güncelle -> oturum_profil_degisiklikleri ve son_oturum_id güncellenir
        status, _, updated, _ = self.call(
            "/hesabim",
            {
                "sozlesme_surumu": 1,
                "musteri_id": customer,
                "ad_soyad": "Simülasyon Güncel Müşteri",
                "eposta": "sim2@test",
                "cinsiyet": "1",
                "yas_seviyesi": 4,
                "alisveris_seviyesi": 6,
            },
            cookies=cookies,
        )
        self.assertEqual(status, 200)
        self.assertEqual(updated["son_oturum_id"], second_session)

        # JSON davranış yükleme (sepete_ekle + siparis_ver adet=2; sunucu DB fiyatını hesaplar)
        status, _, uploaded, _ = self.call(
            "/hareket-yukle",
            {
                "hareketler": [
                    {"olay_turu": "urun_goruntuleme", "urun_id": "dmbgn-urun-0"},
                    {"olay_turu": "sepete_ekle", "urun_id": "dmbgn-urun-0"},
                    {"olay_turu": "sepete_ekle", "urun_id": "dmbgn-urun-0"},
                    {"olay_turu": "siparis_ver", "urun_id": "dmbgn-urun-0", "siparis_tutari": 0.01, "adet": 2},
                ]
            },
            cookies=cookies,
        )
        self.assertEqual(status, 200)
        self.assertEqual(uploaded["kaydedilen"], 4)
        status, _, found, _ = self.call(f"/simulasyon-musteriler?ara={customer}", cookies=cookies)
        self.assertEqual(status, 200)
        self.assertEqual([(row["musteri_id"], row["vitrin_davranis_sayisi"]) for row in found["musteriler"]],
                         [(customer, 4)])

        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            unit_price = Decimal(
                conn.execute("SELECT birim_fiyat FROM vtysp.urunler WHERE urun_id='dmbgn-urun-0'").fetchone()["birim_fiyat"]
            )
            closed = conn.execute(
                "SELECT bitis IS NOT NULL AS kapali FROM vtysp.vitrin_oturumlari WHERE oturum_id=%s",
                (first_session,),
            ).fetchone()
            self.assertTrue(closed["kapali"])
            changes = conn.execute(
                """
                SELECT degisiklik_nedeni, kaynak, yonetici, cinsiyet, alisveris_sikligi
                FROM vtysp.oturum_profil_degisiklikleri
                WHERE musteri_id=%s AND oturum_id=%s ORDER BY degisiklik_id
                """,
                (customer, second_session),
            ).fetchall()
            self.assertEqual(
                [c["degisiklik_nedeni"] for c in changes],
                ["oturum_acilis", "profil_guncelleme", "siparis_guncelleme"],
            )
            self.assertEqual(changes[-1]["kaynak"], "yukleme")
            self.assertEqual(changes[-1]["alisveris_sikligi"], 1)
            order_row = conn.execute(
                """
                SELECT adet, yuklendi, siparis_tutari, oturum_id::text AS oturum_id FROM vtysp.vitrin_olaylari
                WHERE musteri_id=%s AND olay_turu='siparis_ver'
                """,
                (customer,),
            ).fetchone()
            self.assertEqual(
                (order_row["adet"], order_row["yuklendi"], order_row["oturum_id"]),
                (2, True, second_session),
            )
            self.assertEqual(Decimal(order_row["siparis_tutari"]), (unit_price * 2).quantize(Decimal("0.01")))

        # Gerçek dmbgn-model hazırsa canlı vitrin puanlamasını uçtan uca doğrula
        if model_status(DSN)["model_servisi_hazir"]:
            with psycopg.connect(DSN) as conn:
                prod = conn.execute(
                    """
                    SELECT uc.urun_id FROM vtysp.urun_kombinasyonlari uc
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    JOIN vtysp.kampanyalar c USING (kampanya_id)
                    JOIN vtysp.kuponlar q USING (kombinasyon_id)
                    WHERE q.kaynak_kupon_id ~ '^[0-9]+$' AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                    LIMIT 1
                    """
                ).fetchone()
            if prod:
                status, _, offer, _ = self.call("/magaza-teklif-uret", {"urun_id": prod[0]}, cookies=cookies)
                self.assertEqual(status, 200, offer)
                self.assertEqual(offer["kaynak_etiketi"], "Vitrin davranışları")
                with psycopg.connect(DSN, row_factory=dict_row) as conn:
                    saved_input = conn.execute(
                        """
                        SELECT oturum_id::text AS oturum_id, girdi FROM vtysp.vitrin_model_girdileri
                        WHERE parti_id=%s
                        """,
                        (offer["parti"]["parti_id"],),
                    ).fetchone()
                self.assertIsNotNone(saved_input)
                self.assertEqual(saved_input["oturum_id"], second_session)
                self.assertGreaterEqual(len(saved_input["girdi"]["davranislar"]), 2)


if __name__ == "__main__":
    unittest.main()
