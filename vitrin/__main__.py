"""Mağaza vitrini: kupon modülünü kullanan ayrı bir web uygulaması (örnek entegrasyon).

Gerçek bir üründe vitrin ile kupon modülü ayrı sistemlerdir. Bu sunucu:
  - müşteriyi kendisi tanır (e-posta + şifre, imzalı HttpOnly çerez),
  - kupon modülüne yalnız sunucudan sunucuya, mağaza anahtarıyla bağlanır
    (Authorization: Bearer <mağaza>.<anahtar>, X-Musteri-Kimligi: <oturumdaki müşteri>),
  - tarayıcının gönderdiği müşteri kimliğini dikkate almaz; her isteğe oturumdaki müşteriyi yazar.
Anahtar tarayıcıya hiç gitmez. Kupon modülü ayrıca her isteğin o müşteriye ait olduğunu denetler.
"""
import json
import logging
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

import psycopg

from autokdd.hesap import (
    AccountError, activate_customer, authenticate, cookie_value, issue_session, read_session,
    register_customer, session_cookie,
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
# Kupon modülünde mağazaya açık uçlar; katalog oturumsuz da gezilebilir.
PROXY_GET = {"/urunler", "/urun", "/magaza-teklifleri", "/musteri-profil", "/musteri-atamalari",
             "/vitrin-sepet", "/vitrin-siparisleri"}
PROXY_POST = {"/vitrin-olay", "/magaza-teklif-uret", "/teklif", "/hesabim", "/vitrin-sepetten-cikar"}
ANONYMOUS_GET = {"/urunler", "/urun"}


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
        return session if session and session["rol"] == "musteri" else None

    def signed_in(self, account):
        cookie = session_cookie(COOKIE, issue_session(account, scope="vitrin"))
        return self.reply(account, headers=[("Set-Cookie", cookie)])

    def do_GET(self):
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
        session = self.customer()
        if url.path == "/oturum":
            if not session:
                return self.reply({"mesaj": "Oturum yok."}, status=401)
            status, data = coupon_module("GET", "/musteri-profil?" + urlencode({"musteri": session["musteri_id"]}),
                                         session["musteri_id"])
            name = json.loads(data).get("ad_soyad") if status == 200 else None
            return self.reply(dict(session, ad_soyad=name))
        if url.path not in PROXY_GET:
            return self.send_error(404)
        params = parse_qs(url.query, max_num_fields=8)
        if session:
            if "musteri" in params or url.path not in ANONYMOUS_GET:
                params["musteri"] = [session["musteri_id"]]
        elif url.path not in ANONYMOUS_GET:
            return self.reply({"mesaj": "Bu işlem için giriş yapın."}, status=401)
        else:
            params.pop("yalniz_uygun", None)
            params.pop("musteri", None)
        status, data = coupon_module("GET", url.path + "?" + urlencode(params, doseq=True),
                                     session and session["musteri_id"])
        return self.reply(data, status=status)

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in PROXY_POST | {"/giris", "/cikis", "/etkinlestir", "/kayit"}:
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
            if path == "/giris":
                account = authenticate(DSN, body.get("eposta"), body.get("sifre"), roles=("musteri",))
                if not account:
                    return self.reply({"mesaj": "E-posta veya şifre hatalı."}, status=401)
                return self.signed_in(account)
            if path == "/etkinlestir":
                return self.signed_in(activate_customer(DSN, body.get("musteri_no"), body.get("eposta"), body.get("sifre")))
            if path == "/kayit":
                return self.signed_in(register_customer(DSN, body.get("ad_soyad"), body.get("eposta"), body.get("sifre")))
            if path == "/cikis":
                return self.reply({"durum": "cikis"}, headers=[("Set-Cookie", session_cookie(COOKIE, "", 0))])
        except AccountError as exc:
            return self.reply({"mesaj": str(exc)}, status=400)
        except psycopg.Error:
            return self.reply({"mesaj": "Hesap işlemi şu an yapılamıyor."}, status=503)
        session = self.customer()
        if not session:
            return self.reply({"mesaj": "Bu işlem için giriş yapın."}, status=401)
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
