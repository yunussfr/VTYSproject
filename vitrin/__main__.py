"""Mağaza vitrini: kupon modülünü kullanan ayrı bir web uygulaması (örnek entegrasyon).

Gerçek bir üründe vitrin ile kupon modülü ayrı sistemlerdir. Bu sunucu:
  - yöneticiyi doğrular, simülasyonda seçilen müşteriyi oturumla eşler,
  - kupon modülüne yalnız sunucudan sunucuya, mağaza anahtarıyla bağlanır
    (Authorization: Bearer <mağaza>.<anahtar>, X-Musteri-Kimligi: <oturumdaki müşteri>),
  - tarayıcının gönderdiği müşteri kimliğini dikkate almaz; her isteğe oturumdaki müşteriyi yazar.
Anahtar tarayıcıya hiç gitmez. Kupon modülü ayrıca her isteğin o müşteriye ait olduğunu denetler.
"""
import json
import logging
import os
import re
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

import psycopg
from psycopg.rows import dict_row
from autokdd.musteri import _ensure_space_coordinates
from autokdd.vitrin import StorefrontEventError, import_events

from autokdd.hesap import (
    AccountError, EMAIL, authenticate, cookie_value, issue_session, open_visit, read_session, session_cookie,
)

DSN = os.environ.get("VTYS_DEMO_DSN")
KUPON_URL = os.environ.get("VTYS_KUPON_URL", "http://127.0.0.1:8030").rstrip("/")
STORE_NAME = os.environ.get("VTYS_MAGAZA_ADI", "vitrin")
STORE_KEY = os.environ.get("VTYS_MAGAZA_ANAHTARI", "local-demo-only-vitrin")
COOKIE = "vitrin_oturum"

FILES = Path(__file__).resolve().parent.parent / "panel"
STATIC = {"/magaza": ("magaza.html", "text/html"), "/style.css": ("style.css", "text/css"),
          "/magaza.css": ("magaza.css", "text/css"), "/offer.js": ("offer.js", "text/javascript"),
          "/magaza.js": ("magaza.js", "text/javascript"), "/katalog.js": ("katalog.js", "text/javascript")}
# Kupon modülünde mağazaya açık uçlar.
PROXY_GET = {"/urunler", "/urun", "/magaza-teklifleri", "/musteri-profil", "/musteri-atamalari",
             "/vitrin-sepet", "/vitrin-siparisleri"}
PROXY_POST = {"/vitrin-olay", "/magaza-teklif-uret", "/teklif", "/hesabim", "/vitrin-sepetten-cikar"}


def coupon_module(method, path, customer, body=None):
    """Kupon modülüne mağaza anahtarıyla istek gönderir; (durum, yanıt baytları) döndürür."""
    headers = {"Authorization": f"Bearer {STORE_NAME}.{STORE_KEY}", "Accept": "application/json"}
    if customer:
        headers["X-Musteri-Kimligi"] = customer
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    try:
        with urlopen(Request(KUPON_URL + path, data, headers, method=method), timeout=150) as response:
            return response.status, response.read()
    except HTTPError as error:
        return error.code, error.read()
    except URLError:
        return 503, json.dumps({"mesaj": "Kupon servisine şu an ulaşılamıyor."}).encode()


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, mime="application/json", status=200, headers=()):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def customer(self):
        session = read_session(cookie_value(self.headers.get("Cookie"), COOKIE), scope="vitrin")
        if not session or session["rol"] != "personel" or not session["oturum_id"]:
            return None
        with psycopg.connect(DSN, connect_timeout=4) as conn:
            valid = conn.execute("""
                SELECT 1 FROM vtysp.vitrin_oturumlari o JOIN vtysp.hesaplar h ON h.kullanici_adi=o.yonetici
                WHERE o.oturum_id=%s AND o.yonetici=%s AND o.musteri_id=%s AND h.rol='personel'
                  AND o.bitis IS NULL AND o.son_gecerlilik > now()
            """, (session["oturum_id"], session["kullanici_adi"], session["musteri_id"])).fetchone()
        return session if valid else None

    def signed_in(self, account, selection=None, previous=None):
        admin = account["kullanici_adi"]
        with psycopg.connect(DSN, row_factory=dict_row, connect_timeout=4) as conn:
            if selection and "ad_soyad" in selection:
                name = " ".join(str(selection.get("ad_soyad") or "").split())
                if not 3 <= len(name) <= 120:
                    raise AccountError("Müşteri adı 3 ile 120 karakter arasında olmalı.")
                email = str(selection.get("eposta") or "").strip().lower() or None
                if email and (len(email) > 160 or not EMAIL.fullmatch(email)):
                    raise AccountError("Geçerli bir e-posta adresi girin.")
                gender = selection.get("cinsiyet") or None
                if gender not in (None, "0", "1", "default"):
                    raise AccountError("Cinsiyet alanı geçersiz.")
                raw_age = selection.get("yas_seviyesi")
                try:
                    age = None if raw_age in (None, "") else int(raw_age)
                except (ValueError, TypeError) as exc:
                    raise AccountError("Yaş seviyesi 0 ile 8 arasında olmalı.") from exc
                if age is not None and not 0 <= age <= 8:
                    raise AccountError("Yaş seviyesi 0 ile 8 arasında olmalı.")
                raw_level = selection.get("alisveris_seviyesi")
                try:
                    level = None if raw_level in (None, "") else int(raw_level)
                except (ValueError, TypeError) as exc:
                    raise AccountError("Alışveriş seviyesi geçersiz.") from exc
                if level is not None and level not in (-1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10):
                    raise AccountError("Alışveriş seviyesi geçersiz.")
                customer = "web-" + secrets.token_hex(5)
                conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s)", (customer,))
                conn.execute("""INSERT INTO vtysp.musteri_profilleri
                    (musteri_id, ad_soyad, eposta, cinsiyet, yas_seviyesi, alisveris_seviyesi, profil_kaynagi, uyelik_seviyesi)
                    VALUES (%s,%s,%s,%s,%s,%s,'vitrin','Yeni')""",
                             (customer, name, email, gender, age, level))
                _ensure_space_coordinates(conn, customer, "Yeni", 0.0, 0)
            else:
                default = "dmbgn-3912" if admin == "admin2@ornek.test" else "dmbgn-6777"
                customer = str(selection.get("musteri_id", "")).strip() if selection is not None else default
                if customer.isdecimal():
                    customer = "dmbgn-" + customer
                if not conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s", (customer,)).fetchone():
                    if selection is not None:
                        raise AccountError("Müşteri bulunamadı.")
                    customer = "demo-musteri-001"
            if previous:
                conn.execute("UPDATE vtysp.vitrin_oturumlari SET bitis=now() WHERE oturum_id=%s AND bitis IS NULL",
                             (previous["oturum_id"],))
            account = dict(kullanici_adi=admin, rol="personel", musteri_id=customer,
                           oturum_id=open_visit(conn, customer, admin))
        cookie = session_cookie(COOKIE, issue_session(account, scope="vitrin"))
        return self.reply(account, headers=[("Set-Cookie", cookie)])

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path.startswith("/vitrin-web/"):
            self.path = self.path[len("/vitrin-web"):]
            url = urlsplit(self.path)
        if url.path == "/":
            self.send_response(302)
            self.send_header("Location", "/magaza")
            self.send_header("Content-Length", "0")
            return self.end_headers()
        if url.path in STATIC:
            name, mime = STATIC[url.path]
            return self.reply((FILES / name).read_bytes(), mime)
        image = re.fullmatch(r"/gorseller/(\d{1,20})\.jpg", url.path)
        if image and (FILES / "gorseller" / (image[1] + ".jpg")).is_file():
            data = (FILES / "gorseller" / (image[1] + ".jpg")).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=86400")
            self.end_headers()
            return self.wfile.write(data)
        try:
            session = self.customer()
        except psycopg.Error:
            return self.reply({"mesaj": "Oturum kontrol edilemedi."}, status=503)
        if not session:
            return self.reply({"mesaj": "Yönetici girişi gerekli."}, status=401)
        if url.path == "/oturum":
            status, data = coupon_module("GET", "/musteri-profil?" + urlencode({"musteri": session["musteri_id"]}),
                                         session["musteri_id"])
            profile = json.loads(data) if status == 200 else {}
            return self.reply(dict(session, yonetici=session["kullanici_adi"],
                                   ad_soyad=profile.get("ad_soyad"),
                                   profil_kaynagi=profile.get("profil_kaynagi")))
        if url.path == "/simulasyon-musteriler":
            params = parse_qs(url.query, max_num_fields=8)
            search = params.get("ara", [""])[0].strip()
            try:
                limit = min(30, max(1, int(params.get("limit", ["12"])[0])))
            except ValueError:
                limit = 12
            with psycopg.connect(DSN, row_factory=dict_row, connect_timeout=4) as conn:
                rows = conn.execute("""
                    SELECT k.musteri_id,
                           coalesce(p.ad_soyad, k.musteri_id) AS ad_soyad,
                           coalesce(p.profil_kaynagi, 'dmbgn') AS profil_kaynagi,
                           coalesce(p.uyelik_seviyesi, 'Standart') AS uyelik_seviyesi,
                           (SELECT count(*) FROM vtysp.vitrin_olaylari v
                            WHERE v.musteri_id=k.musteri_id AND v.olay_turu IN ('sepete_ekle','siparis_ver'))::int AS vitrin_davranis_sayisi
                    FROM vtysp.kullanicilar k
                    LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
                    WHERE (%(ara)s = ''
                           OR strpos(lower(k.musteri_id), lower(%(ara)s)) > 0
                           OR strpos(lower(coalesce(p.ad_soyad, '')), lower(%(ara)s)) > 0)
                    ORDER BY (k.musteri_id = %(aktif)s) DESC,
                             (k.musteri_id IN ('dmbgn-6777','dmbgn-3912','dmbgn-11420','dmbgn-4875')) DESC,
                             (coalesce(p.profil_kaynagi, '') = 'vitrin') DESC,
                             k.musteri_id
                    LIMIT %(limit)s
                """, {"ara": search, "aktif": session["musteri_id"], "limit": limit}).fetchall()
            return self.reply({"musteriler": list(rows)})
        if url.path not in PROXY_GET:
            return self.send_error(404)
        params = parse_qs(url.query, max_num_fields=8)
        params["musteri"] = [session["musteri_id"]]
        status, data = coupon_module("GET", url.path + "?" + urlencode(params, doseq=True),
                                     session and session["musteri_id"])
        return self.reply(data, status=status)

    def do_POST(self):
        if urlsplit(self.path).path.startswith("/vitrin-web/"):
            self.path = self.path[len("/vitrin-web"):]
        path = urlsplit(self.path).path
        if path not in PROXY_POST | {"/giris", "/cikis", "/simulasyon", "/hareket-yukle"}:
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256000 or self.headers.get_content_type() != "application/json":
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError
        except ValueError:
            return self.reply({"mesaj": "İstek okunamadı."}, status=400)
        try:
            session = self.customer()
            if path == "/giris":
                email, password = body.get("eposta"), body.get("sifre")
                if not isinstance(email, str) or not EMAIL.fullmatch(email.strip()) or not isinstance(password, str) or not password:
                    raise AccountError("Geçerli bir e-posta ve şifre girin.")
                account = authenticate(DSN, email, password, roles=("personel",))
                if not account:
                    return self.reply({"mesaj": "E-posta veya şifre hatalı."}, status=401)
                return self.signed_in(account, previous=session)
            if path == "/cikis":
                if session:
                    with psycopg.connect(DSN, connect_timeout=4) as conn:
                        conn.execute("UPDATE vtysp.vitrin_oturumlari SET bitis=now() WHERE oturum_id=%s", (session["oturum_id"],))
                return self.reply({"durum": "cikis"}, headers=[("Set-Cookie", session_cookie(COOKIE, "", 0))])
            if not session:
                return self.reply({"mesaj": "Yönetici girişi gerekli."}, status=401)
            if path == "/simulasyon":
                return self.signed_in(session, body, session)
            if path == "/hareket-yukle":
                return self.reply(import_events(DSN, session, body.get("hareketler")))
        except (AccountError, StorefrontEventError) as exc:
            return self.reply({"mesaj": str(exc)}, status=400)
        except psycopg.Error:
            return self.reply({"mesaj": "Hesap işlemi şu an yapılamıyor."}, status=503)
        if path in ("/vitrin-olay", "/magaza-teklif-uret", "/hesabim"):
            body["oturum_id"] = session["oturum_id"]
        if "musteri_id" in body or path != "/teklif":
            body["musteri_id"] = session["musteri_id"]
        status, data = coupon_module("POST", path, session["musteri_id"], body)
        return self.reply(data, status=status)

    def log_request(self, code="-", size="-"):
        pass


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    port = int(os.environ.get("VTYS_VITRIN_PORT", "8031"))
    with ThreadingHTTPServer((os.getenv("VTYS_BIND", "127.0.0.1"), port), Handler) as server:
        print(f"http://127.0.0.1:{port}/magaza", flush=True)
        server.serve_forever()
