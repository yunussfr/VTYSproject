import json
import os
import logging

from autokdd.queries import trace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psycopg

from autokdd.demo import BatchConflict, process
from autokdd.elle import CATALOG
from autokdd.uretici import generate
from autokdd.teklif import OfferError, handle

DSN = os.environ.get("VTYS_DEMO_DSN")

ROOT = Path(__file__).parent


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
            return self.reply(list(CATALOG.values()))
        mime = {"/": "text/html", "/app.js": "text/javascript", "/offer.js": "text/javascript", "/style.css": "text/css"}
        if self.path not in mime:
            return self.send_error(404)
        path = "index.html" if self.path == "/" else self.path[1:]
        self.reply((ROOT / path).read_bytes(), mime[self.path])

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
