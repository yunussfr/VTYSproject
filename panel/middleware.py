"""Ortak FastAPI ara katmanları: Request ID, erişim loglama, güvenlik başlıkları, hız sınırlama."""
from collections import defaultdict, deque
import json
import logging
import os
import threading
import time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from autokdd.queries import request_id as sql_request_id

access_logger = logging.getLogger("vtys.access")

MAX_BODY_BYTES = 256 * 1024


class SlidingWindowRateLimiter:
    """IP bazlı kayan pencereli hız sınırlayıcı (genel + giriş uçları için ayrı sınır)."""

    def __init__(self, general_per_min: int | None = None, login_per_min: int | None = None):
        self._general_override = general_per_min
        self._login_override = login_per_min
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    @property
    def general_limit(self) -> int:
        if self._general_override is not None:
            return self._general_override
        return int(os.environ.get("VTYS_RATE_LIMIT_PER_MIN", "300"))

    @property
    def login_limit(self) -> int:
        if self._login_override is not None:
            return self._login_override
        return int(os.environ.get("VTYS_LOGIN_RATE_LIMIT_PER_MIN", "20"))

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, key: str, limit: int, window_seconds: float = 60.0) -> tuple[bool, int, int]:
        """(izinli, kalan, retry_after_saniye) döndürür."""
        if limit <= 0:
            return True, 0, 0
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, int(window_seconds - (now - bucket[0])) + 1)
                return False, 0, retry_after
            bucket.append(now)
            remaining = max(0, limit - len(bucket))
            if len(self._buckets) > 4096:
                stale = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    self._buckets.pop(k, None)
            return True, remaining, 0


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def same_origin_ok(request: Request) -> bool:
    """Tarayıcı kaynaklı Origin/Referer başlığı varsa Host ile eşleştiğini doğrular."""
    host = (request.headers.get("host") or "").strip().lower()
    if not host:
        return True
    for header in ("origin", "referer"):
        raw = (request.headers.get(header) or "").strip()
        if not raw or raw == "null":
            continue
        parsed = urlsplit(raw)
        if parsed.netloc and parsed.netloc.lower() != host:
            return False
    return True


def is_static_path(path: str) -> bool:
    return path.endswith((".css", ".js", ".jpg", ".png", ".svg", ".ico")) or path.startswith("/gorseller/")


class SecurityAndObservabilityMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, *, service_name: str, rate_limiter: SlidingWindowRateLimiter):
        super().__init__(app)
        self.service_name = service_name
        self.rate_limiter = rate_limiter

    async def dispatch(self, request: Request, call_next):
        req_id = (request.headers.get("x-request-id") or "").strip()[:64] or uuid4().hex
        request.state.request_id = req_id
        token = sql_request_id.set(req_id)
        started = time.perf_counter()
        path = request.url.path
        ip = client_ip(request)
        rate_headers: dict[str, str] = {}

        try:
            # İstek gövde boyutu denetimi (Slowloris / büyük payload koruması)
            content_length = request.headers.get("content-length")
            if content_length:
                try:
                    if int(content_length) > MAX_BODY_BYTES:
                        return self._finalize(
                            JSONResponse(
                                {"mesaj": "İstek gövdesi izin verilen boyutu aşıyor."},
                                status_code=413,
                            ),
                            req_id,
                            path,
                            request.method,
                            ip,
                            started,
                            rate_headers,
                        )
                except ValueError:
                    return self._finalize(
                        JSONResponse({"mesaj": "Geçersiz Content-Length başlığı."}, status_code=400),
                        req_id,
                        path,
                        request.method,
                        ip,
                        started,
                        rate_headers,
                    )

            # Hız sınırlama (statik varlıklar ve sağlık uçları hariç; /giris için sıkı sınır)
            if not is_static_path(path) and path not in ("/durum", "/openapi.json", "/docs", "/redoc"):
                if path == "/giris" and request.method == "POST":
                    limit = self.rate_limiter.login_limit
                    bucket_key = f"{self.service_name}:login:{ip}"
                else:
                    limit = self.rate_limiter.general_limit
                    bucket_key = f"{self.service_name}:api:{ip}"
                allowed, remaining, retry_after = self.rate_limiter.check(bucket_key, limit)
                if limit > 0:
                    rate_headers["X-RateLimit-Limit"] = str(limit)
                    rate_headers["X-RateLimit-Remaining"] = str(remaining)
                if not allowed:
                    rate_headers["Retry-After"] = str(retry_after)
                    return self._finalize(
                        JSONResponse(
                            {"mesaj": "Çok fazla istek gönderildi. Lütfen biraz bekleyin."},
                            status_code=429,
                        ),
                        req_id,
                        path,
                        request.method,
                        ip,
                        started,
                        rate_headers,
                    )

            response = await call_next(request)
            return self._finalize(response, req_id, path, request.method, ip, started, rate_headers)
        finally:
            sql_request_id.reset(token)

    def _finalize(self, response, req_id, path, method, ip, started, extra_headers):
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        response.headers["X-Request-ID"] = req_id
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
        if "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        for k, v in extra_headers.items():
            response.headers[k] = v
        access_logger.info(
            json.dumps(
                {
                    "servis": self.service_name,
                    "istek_id": req_id,
                    "metot": method,
                    "yol": path,
                    "durum": response.status_code,
                    "sure_ms": duration_ms,
                    "istemci": ip,
                },
                ensure_ascii=False,
            )
        )
        return response
