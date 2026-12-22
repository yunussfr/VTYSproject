"""Kupon Atölyesi Panel & Kupon Modülü FastAPI uygulaması."""
from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
import re

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
import psycopg

from autokdd.db import close_pools, get_pool
from autokdd.demo import BatchConflict
from autokdd.dmbgn_teklif import ModelOfferError, ModelUnavailable
from autokdd.hesap import (
    AccountError,
    csrf_cookie,
    ensure_service_accounts,
    new_csrf_token,
    validate_runtime_secrets,
)
from autokdd.musteri import ProfileValidationError
from autokdd.teklif import OfferError
from autokdd.vitrin import StorefrontEventError
from panel.deps import CSRF_COOKIE, get_dsn, read_verified_staff
from panel.middleware import SecurityAndObservabilityMiddleware, SlidingWindowRateLimiter
from panel.routers import auth, catalog, offers, storefront

logger = logging.getLogger("vtys.panel")

ROOT = Path(__file__).parent
ASSETS = {
    "/style.css": "text/css",
    "/magaza.css": "text/css",
    "/app.js": "text/javascript",
    "/offer.js": "text/javascript",
    "/magaza.js": "text/javascript",
    "/uzay.js": "text/javascript",
    "/katalog.js": "text/javascript",
}


def create_app(*, rate_limiter: SlidingWindowRateLimiter | None = None, dsn_override: str | None = None) -> FastAPI:
    limiter = rate_limiter or SlidingWindowRateLimiter()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        validate_runtime_secrets("panel")
        dsn = dsn_override if dsn_override is not None else get_dsn()
        if dsn:
            try:
                get_pool(dsn)
                ensure_service_accounts(dsn)
            except psycopg.Error:
                logger.exception("Başlangıçta PostgreSQL havuzu veya servis hesapları hazırlanamadı.")
        try:
            yield
        finally:
            close_pools()

    application = FastAPI(
        title="Kupon Atölyesi API",
        description="AutoKDD + DMBGN kupon öneri, katalog, müşteri uzayı ve vitrin entegrasyon servisi.",
        version="2.0.0",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
    )
    application.state.rate_limiter = limiter
    application.state.dsn_override = dsn_override

    application.add_middleware(
        SecurityAndObservabilityMiddleware,
        service_name="panel",
        rate_limiter=limiter,
    )

    @application.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        message = exc.detail if isinstance(exc.detail, str) else "İstek reddedildi."
        return JSONResponse({"mesaj": message}, status_code=exc.status_code, headers=exc.headers)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        req_id = getattr(request.state, "request_id", "-")
        logger.warning("Doğrulama hatası (istek_id=%s, yol=%s): %s", req_id, request.url.path, exc.errors())
        return JSONResponse(
            {"mesaj": "İstek verisi doğrulanamadı.", "detaylar": exc.errors()},
            status_code=400,
        )

    @application.exception_handler(ProfileValidationError)
    @application.exception_handler(StorefrontEventError)
    @application.exception_handler(ModelOfferError)
    @application.exception_handler(AccountError)
    async def domain_bad_request_handler(request: Request, exc: Exception):
        return JSONResponse({"mesaj": str(exc)}, status_code=400)

    @application.exception_handler(ModelUnavailable)
    async def model_unavailable_handler(request: Request, exc: ModelUnavailable):
        req_id = getattr(request.state, "request_id", "-")
        logger.warning("Model servisi erişilemiyor (istek_id=%s): %s", req_id, exc)
        return JSONResponse({"mesaj": str(exc)}, status_code=503)

    @application.exception_handler(OfferError)
    async def offer_conflict_handler(request: Request, exc: OfferError):
        return JSONResponse({"mesaj": str(exc)}, status_code=409)

    @application.exception_handler(BatchConflict)
    async def batch_conflict_handler(request: Request, exc: BatchConflict):
        return JSONResponse(dict(exc.result, mesaj=str(exc)), status_code=409)

    @application.exception_handler(psycopg.Error)
    async def postgres_error_handler(request: Request, exc: psycopg.Error):
        req_id = getattr(request.state, "request_id", "-")
        logger.exception("PostgreSQL hatası (istek_id=%s, yol=%s)", req_id, request.url.path)
        return JSONResponse(
            {"mesaj": "Veritabanı işlemi tamamlanamadı. PostgreSQL bağlantısını kontrol edin."},
            status_code=503,
        )

    @application.exception_handler(ValueError)
    async def value_error_handler(request: Request, exc: ValueError):
        return JSONResponse({"mesaj": str(exc) or "Geçersiz istek."}, status_code=400)

    @application.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception):
        req_id = getattr(request.state, "request_id", "-")
        logger.exception("Beklenmeyen sunucu hatası (istek_id=%s, yol=%s)", req_id, request.url.path)
        return JSONResponse({"mesaj": "Beklenmeyen bir sunucu hatası oluştu."}, status_code=500)

    application.include_router(auth.router)
    application.include_router(catalog.router)
    application.include_router(offers.router)
    application.include_router(storefront.router)

    @application.get("/", include_in_schema=False)
    def index_page(request: Request):
        staff = read_verified_staff(request)
        if not staff:
            return RedirectResponse(url="/giris", status_code=303)
        response = HTMLResponse((ROOT / "index.html").read_text(encoding="utf-8"))
        if not request.cookies.get(CSRF_COOKIE):
            response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, new_csrf_token()))
        return response

    @application.get("/giris", include_in_schema=False)
    def login_page():
        return HTMLResponse((ROOT / "giris.html").read_text(encoding="utf-8"))

    for asset_path, mime in ASSETS.items():
        file_path = ROOT / asset_path[1:]

        def _make_asset_handler(target: Path, media_type: str):
            def _serve_asset():
                return Response(
                    content=target.read_bytes(),
                    media_type=f"{media_type}; charset=utf-8",
                )

            return _serve_asset

        application.add_api_route(
            asset_path,
            _make_asset_handler(file_path, mime),
            methods=["GET"],
            include_in_schema=False,
        )

    @application.get("/gorseller/{filename}", include_in_schema=False)
    def product_image(filename: str):
        match = re.fullmatch(r"(\d{1,20})\.jpg", filename)
        if not match:
            return JSONResponse({"mesaj": "Görsel bulunamadı."}, status_code=404)
        target = ROOT.parent / "vitrin" / "gorseller" / filename
        if not target.is_file():
            return JSONResponse({"mesaj": "Görsel bulunamadı."}, status_code=404)
        return FileResponse(
            target,
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400"},
        )

    return application


app = create_app()
