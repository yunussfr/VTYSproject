import json
import os
import logging
import re

from autokdd.queries import trace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import psycopg

from autokdd.demo import BatchConflict, process
from autokdd.dmbgn_teklif import (
    ModelOfferError,
    ModelUnavailable,
    coupon_page as dmbgn_coupon_page,
    eligible_samples,
    live_input_readiness,
    model_status,
    score_batch,
)
from autokdd.katalog import coupon_page, form_catalog, product_detail, products
from autokdd.musteri import (
    ProfileValidationError,
    customer_predictions,
    customer_profile,
    generate_storefront_offer,
    save_customer_profile,
    storefront_offer_source,
)
from autokdd.uretici import generate
from autokdd.vitrin import StorefrontEventError, customer_events, record_event, customer_cart, customer_orders, remove_cart_item
from autokdd.teklif import OfferError, accepted_offers, archive_options, customer_page, handle
from autokdd.uzay import customer_space
from autokdd.hesap import (
    AccountError, EMAIL, authenticate, batch_owners, check_store_key, cookie_value, ensure_service_accounts,
    issue_session, offer_owner, read_session, session_cookie,
)
from autokdd.kume_teklif import accepted_cluster_offers, cluster_offer

DSN = os.environ.get("VTYS_DEMO_DSN")

ROOT = Path(__file__).parent
PAGES = {"/": "index.html", "/giris": "giris.html"}
# Vitrin ayrı bir uygulamadır (vitrin/__main__.py); modül eski /magaza adresini oraya yönlendirir.
VITRIN_URL = os.environ.get("VTYS_VITRIN_INTERNAL_URL", "http://127.0.0.1:8031").rstrip("/")
SESSION_COOKIE = "kupon_oturum"
# Yetki: personel oturumu her şeyi kullanır. Vitrin sunucusu yalnız aşağıdaki uçlara, mağaza
# anahtarı (Authorization: Bearer) ve adına istek yaptığı müşteriyle (X-Musteri-Kimligi) erişir.
PUBLIC_GET = {"/durum", "/giris", "/oturum", "/magaza"}
STORE_GET = {"/urunler", "/urun", "/magaza-teklifleri", "/musteri-profil", "/musteri-atamalari",
             "/vitrin-sepet", "/vitrin-siparisleri"}
STORE_POST = {"/vitrin-olay", "/magaza-teklif-uret", "/teklif", "/hesabim", "/vitrin-sepetten-cikar"}
ASSETS = {"/style.css": "text/css", "/magaza.css": "text/css", "/app.js": "text/javascript",
          "/offer.js": "text/javascript", "/magaza.js": "text/javascript", "/uzay.js": "text/javascript",
          "/katalog.js": "text/javascript"}


def reject_constant(value):
    raise ValueError(value)


class Handler(BaseHTTPRequestHandler):
    def storefront_proxy(self, path, method="GET"):
        headers = {key: self.headers[key] for key in ("Cookie", "Content-Type") if self.headers.get(key)}
        data = None
        if method == "POST":
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 256000:
                    raise ValueError
                data = self.rfile.read(size)
            except ValueError:
                return self.reply({"mesaj": "İstek okunamadı."}, status=400)
        try:
            response = urlopen(Request(VITRIN_URL + path, data=data, headers=headers, method=method), timeout=150)
        except HTTPError as error:
            response = error
        except (URLError, TimeoutError, OSError):
            return self.reply({"mesaj": "Mağaza servisine ulaşılamıyor."}, status=503)
        with response:
            body = response.read()
            self.send_response(response.status)
            for name in ("Content-Type", "Set-Cookie", "Cache-Control"):
                for value in response.headers.get_all(name, []):
                    self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def reply(self, data, mime="application/json", status=200, headers=()):
        if not isinstance(data, bytes):
            data = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def staff(self):
        session = read_session(cookie_value(self.headers.get("Cookie"), SESSION_COOKIE))
        return session if session and session["rol"] == "personel" else None

    def store_claims_ok(self, url, body):
        """Mağaza isteğindeki bütün müşteri kimlikleri, mağazanın adına istek yaptığı müşteriyle aynı mı?"""
        customer = (self.headers.get("X-Musteri-Kimligi") or "").strip()
        if body is None:
            params = parse_qs(url.query, max_num_fields=8)
            if url.path in ("/urunler", "/urun") and not params.get("yalniz_uygun"):
                return True
            return bool(customer) and params.get("musteri", [""])[0] == customer
        if not customer or not isinstance(body, dict):
            return False
        claims = set()
        if "musteri_id" in body:
            claims.add(body.get("musteri_id"))
        batch = body.get("parti")
        if isinstance(batch, dict):
            claims.update(row.get("musteri_id") for row in batch.get("satirlar") or [] if isinstance(row, dict))
        if body.get("parti_id"):
            claims.update(batch_owners(DSN, body["parti_id"]))  # yeni parti henüz kayıtlı olmayabilir
        if body.get("teklif_id") is not None:
            claims.add(offer_owner(DSN, body["teklif_id"]))
        return claims == {customer}

    def denied(self, url, body=None):
        """İstek yetkiliyse False; değilse yanıtı gönderip True döndürür."""
        if self.headers.get("Authorization"):
            allowed = STORE_POST if body is not None else STORE_GET
            if url.path not in allowed:
                self.reply({"mesaj": "Mağaza anahtarı bu işlem için yetkili değil."}, status=403)
            elif not check_store_key(DSN, self.headers["Authorization"]):
                self.reply({"mesaj": "Mağaza anahtarı geçersiz."}, status=401,
                           headers=[("WWW-Authenticate", 'Bearer realm="kupon-modulu"')])
            elif not self.store_claims_ok(url, body):
                self.reply({"mesaj": "İstek, oturumu açık müşteriye ait değil."}, status=403)
            else:
                return False
            return True
        if self.staff():
            return False
        if body is None and url.path in PAGES:
            self.send_response(303)
            self.send_header("Location", "/giris")
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self.reply({"mesaj": "Oturum açın."}, status=401)
        return True

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/durum":
            return self.reply({"kayit": bool(DSN)})
        if url.path == "/oturum":
            session = self.staff()
            return self.reply(session or {"mesaj": "Oturum yok."}, status=200 if session else 401)
        if url.path == "/magaza":
            return self.storefront_proxy(self.path)
        if url.path.startswith("/vitrin-web/"):
            return self.storefront_proxy(self.path)
        if url.path in ASSETS or url.path.startswith("/gorseller/") or url.path == "/giris":
            return self.static(url)
        try:
            if self.denied(url):
                return
        except psycopg.Error:
            return self.reply({"mesaj": "Yetki denetimi için PostgreSQL'e ulaşılamadı."}, status=503)
        if urlsplit(self.path).path == "/katalog":
            try:
                wanted = parse_qs(urlsplit(self.path).query).get("urunler", [""])[0]
                with trace():
                    return self.reply(form_catalog(DSN, [item for item in wanted.split(",") if item][:50]))
            except psycopg.Error:
                return self.reply({"mesaj": "PostgreSQL kupon kataloğu okunamadı."}, status=503)
        url = urlsplit(self.path)
        if url.path in (
            "/autokdd/dmbgn",
            "/dmbgn/durum",
            "/dmbgn/uygun-kuponlar",
            "/dmbgn/ornek-musteriler",
            "/dmbgn/canli-girdi",
            "/musteriler",
            "/musteri-uzayi",
            "/musteri-profil",
            "/musteri-tahminleri",
            "/magaza-teklifleri",
            "/musteri-atamalari",
            "/kabul-edilen-kume-teklifleri",
            "/vitrin-hareketleri",
            "/vitrin-sepet", "/vitrin-siparisleri",
            "/urunler",
            "/urun",
            "/kuponlar",
        ):
            try:
                params = parse_qs(url.query, max_num_fields=8)
                after = params.get("sonra", [""])[0]
                search = params.get("ara", [""])[0].strip()
                customer = params.get("musteri", ["demo-musteri-001"])[0]
                with trace():
                    if url.path == "/dmbgn/durum":
                        return self.reply(model_status(DSN))
                    if url.path == "/dmbgn/uygun-kuponlar":
                        return self.reply(dmbgn_coupon_page(DSN, customer, params.get("urun", [""])[0], after, search))
                    if url.path == "/dmbgn/ornek-musteriler":
                        return self.reply(eligible_samples(DSN, params.get("urun", ["demo-urun-001"])[0]))
                    if url.path == "/dmbgn/canli-girdi":
                        return self.reply(live_input_readiness(
                            DSN, customer, params.get("urun", [""])[0], params.get("kupon", [""])[0]
                        ))
                    if url.path == "/musteriler":
                        return self.reply(customer_page(DSN, after, search))
                    if url.path == "/musteri-uzayi":
                        limit = int(params.get("limit", ["300"])[0])
                        min_weight = float(params.get("min_weight", ["0.60"])[0])
                        cluster = params.get("kume", [""])[0]
                        selected = params.get("secili", [""])[0]
                        return self.reply(customer_space(DSN, limit, min_weight, cluster, search, selected))
                    if url.path == "/musteri-profil":
                        return self.reply(customer_profile(DSN, customer))
                    if url.path == "/musteri-tahminleri":
                        return self.reply(customer_predictions(DSN, customer))
                    if url.path == "/magaza-teklifleri":
                        return self.reply(storefront_offer_source(DSN, customer, params.get("urun", [""])[0]))
                    if url.path == "/musteri-atamalari":
                        return self.reply(accepted_offers(DSN, customer))
                    if url.path == "/kabul-edilen-kume-teklifleri":
                        return self.reply(accepted_cluster_offers(DSN))
                    if url.path == "/vitrin-hareketleri":
                        return self.reply(customer_events(DSN, customer))
                    if url.path == "/vitrin-sepet":
                        return self.reply(customer_cart(DSN, customer))
                    if url.path == "/vitrin-siparisleri":
                        return self.reply(customer_orders(DSN, customer, int(after) if after else None))
                    if url.path == "/urunler":
                        only_eligible = params.get("yalniz_uygun", [""])[0] in ("1", "true", "evet")
                        eligible_customer = params.get("musteri", [""])[0] if only_eligible else ""
                        return self.reply(products(DSN, search, after, params.get("limit", ["24"])[0], eligible_customer))
                    if url.path == "/urun":
                        found = product_detail(DSN, params.get("urun", [""])[0])
                        return self.reply(found or {"mesaj": "Ürün bulunamadı."}, status=200 if found else 404)
                    if url.path == "/kuponlar":
                        return self.reply(coupon_page(DSN, params.get("urun", [""])[0], after, search))
                    return self.reply(archive_options(DSN, customer))
            except (ProfileValidationError, StorefrontEventError) as exc:
                return self.reply({"mesaj": str(exc)}, status=400)
            except ValueError:
                return self.reply({"mesaj": "Müşteri sorgusu geçersiz."}, status=400)
            except psycopg.Error:
                return self.reply({"mesaj": "Müşteriler veya DMBGN adayları PostgreSQL’den okunamadı."}, status=503)
        if url.path in PAGES:
            return self.reply((ROOT / PAGES[url.path]).read_bytes(), "text/html")
        self.send_error(404)

    def static(self, url):
        if url.path in PAGES:
            return self.reply((ROOT / PAGES[url.path]).read_bytes(), "text/html")
        if url.path in ASSETS:
            return self.reply((ROOT / url.path[1:]).read_bytes(), ASSETS[url.path])
        # Vitrin ürün görsellerinin yerel kopyası (scripts/vitrin_susleme.py --gorseller); yoksa 404.
        image = re.fullmatch(r"/gorseller/(\d{1,20})\.jpg", url.path)
        if image and (ROOT / "gorseller" / (image[1] + ".jpg")).is_file():
            data = (ROOT / "gorseller" / (image[1] + ".jpg")).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=86400")
            self.end_headers()
            return self.wfile.write(data)
        self.send_error(404)

    def log_request(self, code="-", size="-"):
        # BaseHTTPRequestHandler would include the caller and the URL.
        pass

    @trace()
    def do_POST(self):
        if urlsplit(self.path).path.startswith("/vitrin-web/"):
            return self.storefront_proxy(self.path, "POST")
        if self.path not in (
            "/autokdd/dogrula", "/autokdd/uret", "/dmbgn/teklif-uret",
            "/teklif", "/musteri-profil", "/hesabim", "/vitrin-olay",
            "/magaza-teklif-uret", "/kume-teklif", "/vitrin-sepetten-cikar", "/giris", "/cikis",
        ):
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256000 or self.headers.get_content_type() != "application/json":
                raise ValueError
            batch = json.loads(self.rfile.read(size), parse_constant=reject_constant)
            if not isinstance(batch, dict):
                raise ValueError
            if self.path == "/giris":
                username, password = batch.get("kullanici_adi"), batch.get("sifre")
                if not isinstance(username, str) or not EMAIL.fullmatch(username.strip()) or not isinstance(password, str) or not password:
                    return self.reply({"mesaj": "Geçerli bir e-posta ve şifre girin."}, status=400)
                account = authenticate(DSN, username, password, roles=("personel",))
                if not account:
                    return self.reply({"mesaj": "Kullanıcı adı veya şifre hatalı."}, status=401)
                return self.reply(account, headers=[("Set-Cookie", session_cookie(SESSION_COOKIE, issue_session(account)))])
            if self.path == "/cikis":
                return self.reply({"durum": "cikis"}, headers=[("Set-Cookie", session_cookie(SESSION_COOKIE, "", 0))])
            if self.denied(urlsplit(self.path), batch):
                return
            if self.path == "/dmbgn/teklif-uret":
                return self.reply(score_batch(DSN, batch))
            if self.path == "/kume-teklif":
                try:
                    return self.reply(cluster_offer(DSN, batch))
                except ValueError as exc:
                    return self.reply({"mesaj": str(exc)}, status=400)
            if self.path == "/teklif":
                return self.reply(handle(batch, DSN))
            if self.path == "/musteri-profil":
                staff = self.staff()
                return self.reply(save_customer_profile(DSN, batch, yonetici=staff["kullanici_adi"] if staff else None))
            if self.path == "/vitrin-olay":
                return self.reply(record_event(DSN, batch))
            if self.path == "/vitrin-sepetten-cikar":
                return self.reply(remove_cart_item(DSN, str(batch.get("musteri_id") or "").strip(),
                                                   str(batch.get("urun_id") or "").strip()))
            if self.path == "/hesabim":
                visit_id = batch.pop("oturum_id", None)
                return self.reply(save_customer_profile(DSN, batch, kapsam="musteri", oturum_id=visit_id))
            if self.path == "/magaza-teklif-uret":
                return self.reply(
                    generate_storefront_offer(DSN, batch.get("musteri_id", ""), batch.get("urun_id", "b02-urun"),
                                              visit=batch.get("oturum_id"))
                )
            if self.path == "/autokdd/uret":
                batches = generate(batch.get("tohum"))
                results = process(batches, DSN)
                return self.reply({"partiler": batches, "sonuclar": results})
            if batch.get("kaynak") != "elle" or "uretici" in batch:
                return self.reply({"mesaj": "Bu adres yalnız elle giriş içindir."}, status=400)
            self.reply(process([batch], DSN)[0])
        except (ProfileValidationError, StorefrontEventError, ModelOfferError, AccountError) as exc:
            self.reply({"mesaj": str(exc)}, status=400)
        except ModelUnavailable as exc:
            self.reply({"mesaj": str(exc)}, status=503)
        except OfferError as exc:
            self.reply({"mesaj": str(exc)}, status=409)
        except BatchConflict as exc:
            self.reply(dict(exc.result, mesaj=str(exc)), status=409)
        except psycopg.Error:
            self.reply({"mesaj": "Demo kaydı tamamlanamadı. PostgreSQL bağlantısını ve kataloğu kontrol edin."},
                       status=503)
        except (ValueError, RecursionError, OverflowError):
            self.reply({"mesaj": "Parti okunamadı. JSON içeriğini kontrol edin."}, status=400)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if DSN:
        # Personel ve mağaza hesapları ortamdaki şifrelerle hazırlanır (bkz. autokdd/hesap.py).
        try:
            ensure_service_accounts(DSN)
        except psycopg.Error as exc:
            logging.warning("Hesaplar hazırlanamadı: %s", exc)
    with ThreadingHTTPServer((os.getenv("VTYS_BIND", "127.0.0.1"), 8030), Handler) as server:
        print("http://127.0.0.1:8030", flush=True)
        server.serve_forever()
