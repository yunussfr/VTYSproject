import json
import os
import logging

from autokdd.queries import trace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import psycopg

from autokdd.demo import BatchConflict, process
from autokdd.katalog import coupon_page, form_catalog, products
from autokdd.uretici import generate
from autokdd.teklif import OfferError, accepted_offers, archive_options, customer_page, handle

DSN = os.environ.get("VTYS_DEMO_DSN")

ROOT = Path(__file__).parent
PAGES = {"/": "index.html", "/magaza": "magaza.html"}
ASSETS = {"/style.css": "text/css", "/magaza.css": "text/css", "/app.js": "text/javascript",
          "/offer.js": "text/javascript", "/magaza.js": "text/javascript"}


def reject_constant(value):
    raise ValueError(value)


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, mime="application/json", status=200):
        if not isinstance(data, bytes):
            data = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/durum":
            return self.reply({"kayit": bool(DSN)})
        if self.path == "/katalog":
            try:
                with trace():
                    return self.reply(form_catalog(DSN))
            except psycopg.Error:
                return self.reply({"mesaj": "PostgreSQL kupon kataloğu okunamadı."}, status=503)
        url = urlsplit(self.path)
        if url.path in ("/autokdd/dmbgn", "/musteriler", "/musteri-atamalari", "/urunler", "/kuponlar"):
            try:
                params = parse_qs(url.query, max_num_fields=4)
                after = params.get("sonra", [""])[0]
                search = params.get("ara", [""])[0].strip()
                customer = params.get("musteri", ["demo-musteri-001"])[0]
                with trace():
                    if url.path == "/musteriler":
                        return self.reply(customer_page(DSN, after, search))
                    if url.path == "/musteri-atamalari":
                        return self.reply(accepted_offers(DSN, customer))
                    if url.path == "/urunler":
                        return self.reply(products(DSN))
                    if url.path == "/kuponlar":
                        return self.reply(coupon_page(DSN, params.get("urun", [""])[0], after, search))
                    return self.reply(archive_options(DSN, customer))
            except ValueError:
                return self.reply({"mesaj": "Müşteri sorgusu geçersiz."}, status=400)
            except psycopg.Error:
                return self.reply({"mesaj": "Müşteriler veya DMBGN adayları PostgreSQL’den okunamadı."}, status=503)
        if url.path in PAGES:
            return self.reply((ROOT / PAGES[url.path]).read_bytes(), "text/html")
        if url.path in ASSETS:
            return self.reply((ROOT / url.path[1:]).read_bytes(), ASSETS[url.path])
        self.send_error(404)

    def log_request(self, code="-", size="-"):
        # BaseHTTPRequestHandler would include the caller and the URL.
        pass

    @trace()
    def do_POST(self):
        if self.path not in ("/autokdd/dogrula", "/autokdd/uret", "/teklif"):
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256000 or self.headers.get_content_type() != "application/json":
                raise ValueError
            batch = json.loads(self.rfile.read(size), parse_constant=reject_constant)
            if not isinstance(batch, dict):
                raise ValueError
            if self.path == "/teklif":
                return self.reply(handle(batch, DSN))
            if self.path == "/autokdd/uret":
                batches = generate(batch.get("tohum"))
                results = process(batches, DSN)
                return self.reply({"partiler": batches, "sonuclar": results})
            if batch.get("kaynak") != "elle" or "uretici" in batch:
                return self.reply({"mesaj": "Bu adres yalnız elle giriş içindir."}, status=400)
            self.reply(process([batch], DSN)[0])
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
    with ThreadingHTTPServer((os.getenv("VTYS_BIND", "127.0.0.1"), 8030), Handler) as server:
        print("http://127.0.0.1:8030", flush=True)
        server.serve_forever()
