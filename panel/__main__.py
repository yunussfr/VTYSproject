import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from autokdd.elle import CATALOG, validate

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
        if self.path == "/katalog":
            return self.reply(list(CATALOG.values()))
        mime = {"/": "text/html", "/app.js": "text/javascript", "/style.css": "text/css"}
        if self.path not in mime:
            return self.send_error(404)
        path = "index.html" if self.path == "/" else self.path[1:]
        self.reply((ROOT / path).read_bytes(), mime[self.path])

    def do_POST(self):
        if self.path != "/autokdd/dogrula":
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 256000 or self.headers.get_content_type() != "application/json":
                raise ValueError
            batch = json.loads(self.rfile.read(size), parse_constant=reject_constant)
            if not isinstance(batch, dict):
                raise ValueError
            self.reply(validate(batch))
        except (ValueError, RecursionError, OverflowError):
            self.reply({"mesaj": "Parti okunamadı. JSON içeriğini kontrol edin."}, status=400)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8030), Handler) as server:
        print("http://127.0.0.1:8030", flush=True)
        server.serve_forever()
