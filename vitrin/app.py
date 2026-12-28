"""Mağaza vitrini FastAPI uygulaması: kupon modülünü kullanan ayrı web servisi.

Yöneticiyi doğrular, simülasyonda seçilen müşteriyi DB oturumuyla eşler ve kupon modülüne
yalnız sunucudan sunucuya kalıcı HTTP havuzu (httpx.Client) ve mağaza anahtarıyla bağlanır.
"""
from contextlib import asynccontextmanager
import hmac
import json
import logging
import os
from pathlib import Path
import re
import secrets
from typing import Any
from urllib.parse import urlencode

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
import httpx
import psycopg
from psycopg.rows import dict_row
from pydantic import BaseModel, ConfigDict, Field

from autokdd.db import close_pools, connect as db_connect, get_pool, pool_stats
from autokdd.hesap import (
    AccountError,
    EMAIL,
    authenticate,
    csrf_cookie,
    issue_session,
    new_csrf_token,
    open_visit,
    read_session,
    session_cookie,
    validate_runtime_secrets,
)
from autokdd.musteri import _ensure_space_coordinates
from autokdd.vitrin import StorefrontEventError, import_events
from panel.middleware import SecurityAndObservabilityMiddleware, SlidingWindowRateLimiter, same_origin_ok

logger = logging.getLogger("vtys.vitrin")

COOKIE = "vitrin_oturum"
CSRF_COOKIE = "vitrin_csrf"

FILES = Path(__file__).resolve().parent.parent / "panel"
IMAGES = Path(__file__).resolve().parent / "gorseller"
# Yönetici girişte hangi müşteriyi canlandırarak başlar (listede yoksa Fatma Öztürk).
DEFAULT_PERSONA = {
    "admin2@ornek.test": "dmbgn-3912",
    "sunum2@kuponatolyesi.test": "dmbgn-3912",
}
STATIC = {
    "/magaza": ("magaza.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/magaza.css": ("magaza.css", "text/css"),
    "/offer.js": ("offer.js", "text/javascript"),
    "/magaza.js": ("magaza.js", "text/javascript"),
    "/katalog.js": ("katalog.js", "text/javascript"),
}
PROXY_GET = {
    "/tanimli-kuponlar",
    "/kategoriler",
    "/urunler",
    "/urun",
    "/magaza-teklifleri",
    "/musteri-profil",
    "/musteri-atamalari",
    "/vitrin-sepet",
    "/vitrin-sepet-gecmisi",
    "/vitrin-siparisleri",
}
PROXY_POST = {
    "/tanimli-kuponlar",
    "/vitrin-olay",
    "/magaza-teklif-uret",
    "/teklif",
    "/hesabim",
    "/vitrin-sepetten-cikar",
    "/vitrin-sepet-onayla",
}


class VitrinLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    eposta: str = Field(min_length=1, max_length=160)
    sifre: str = Field(min_length=1, max_length=256)


class SimulationSwitchRequest(BaseModel):
    model_config = ConfigDict(extra="allow")
    musteri_id: str | None = None
    ad_soyad: str | None = None
    eposta: str | None = None
    cinsiyet: str | None = None
    yas_seviyesi: int | str | None = None
    alisveris_seviyesi: int | str | None = None


class ImportEventsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hareketler: list[dict[str, Any]] = Field(min_length=1, max_length=100)


def _runtime_settings(request: Request):
    import vitrin.__main__ as vitrin_main

    dsn = getattr(request.app.state, "dsn_override", None)
    if dsn is None:
        dsn = vitrin_main.DSN
    kupon_url = getattr(request.app.state, "kupon_url_override", None) or vitrin_main.KUPON_URL
    store_name = vitrin_main.STORE_NAME
    store_key = vitrin_main.STORE_KEY
    return dsn, kupon_url.rstrip("/"), store_name, store_key


def _check_csrf(request: Request) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if not same_origin_ok(request):
        raise HTTPException(status_code=403, detail="İstek kaynağı (Origin) geçersiz.")
    if os.environ.get("VTYS_DISABLE_CSRF") == "1":
        return
    cookie_token = request.cookies.get(CSRF_COOKIE, "")
    header_token = (request.headers.get("x-csrf-token") or "").strip()
    if not cookie_token or not header_token or not hmac.compare_digest(cookie_token, header_token):
        raise HTTPException(status_code=403, detail="CSRF doğrulama belirteci eksik veya geçersiz.")


def _current_session(request: Request, dsn: str | None) -> dict[str, Any] | None:
    token = request.cookies.get(COOKIE, "")
    session = read_session(token, scope="vitrin")
    if not session or session.get("rol") != "personel" or not session.get("oturum_id"):
        return None
    with db_connect(dsn) as conn:
        valid = conn.execute(
            """
            SELECT 1
            FROM vtysp.vitrin_oturumlari o
            JOIN vtysp.hesaplar h ON h.kullanici_adi = o.yonetici
            WHERE o.oturum_id = %s
              AND o.yonetici = %s
              AND o.musteri_id = %s
              AND h.rol = 'personel'
              AND o.bitis IS NULL
              AND o.son_gecerlilik > now()
              AND (o.sifre_parmak_izi IS NULL OR o.sifre_parmak_izi = md5(h.sifre_ozeti))
            """,
            (session["oturum_id"], session["kullanici_adi"], session["musteri_id"]),
        ).fetchone()
    return session if valid else None


def _signed_in_response(dsn: str, account: dict[str, Any], selection: dict[str, Any] | None = None, previous=None):
    admin = account["kullanici_adi"]
    with db_connect(dsn, row_factory=dict_row) as conn:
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
            conn.execute(
                """
                INSERT INTO vtysp.musteri_profilleri
                    (musteri_id, ad_soyad, eposta, cinsiyet, yas_seviyesi, alisveris_seviyesi, profil_kaynagi, uyelik_seviyesi)
                VALUES (%s,%s,%s,%s,%s,%s,'vitrin','Yeni')
                """,
                (customer, name, email, gender, age, level),
            )
            _ensure_space_coordinates(conn, customer, "Yeni", 0.0, 0)
        else:
            default = DEFAULT_PERSONA.get(admin, "dmbgn-6777")
            customer = str(selection.get("musteri_id", "")).strip() if selection is not None else default
            if customer.isdecimal():
                customer = "dmbgn-" + customer
            if not conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s", (customer,)).fetchone():
                if selection is not None:
                    raise AccountError("Müşteri bulunamadı.")
                customer = "demo-musteri-001"
        if previous:
            conn.execute(
                "UPDATE vtysp.vitrin_oturumlari SET bitis=now() WHERE oturum_id=%s AND bitis IS NULL",
                (previous["oturum_id"],),
            )
        new_account = dict(
            kullanici_adi=admin,
            rol="personel",
            musteri_id=customer,
            oturum_id=open_visit(conn, customer, admin),
        )
    response = JSONResponse(new_account)
    response.headers.append("Set-Cookie", session_cookie(COOKIE, issue_session(new_account, scope="vitrin")))
    response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, new_csrf_token()))
    return response


def create_app(
    *,
    rate_limiter: SlidingWindowRateLimiter | None = None,
    dsn_override: str | None = None,
    kupon_url_override: str | None = None,
    http_transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    limiter = rate_limiter or SlidingWindowRateLimiter()

    def _build_client() -> httpx.Client:
        limits = httpx.Limits(max_connections=32, max_keepalive_connections=16)
        timeout = httpx.Timeout(connect=5.0, read=150.0, write=15.0, pool=10.0)
        if http_transport is not None:
            return httpx.Client(transport=http_transport, timeout=timeout)
        return httpx.Client(limits=limits, timeout=timeout)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        validate_runtime_secrets("vitrin")
        import vitrin.__main__ as vitrin_main

        dsn = dsn_override if dsn_override is not None else vitrin_main.DSN
        if dsn:
            try:
                get_pool(dsn)
            except psycopg.Error:
                logger.exception("Vitrin başlangıcında PostgreSQL havuzu açılamadı.")
        application.state.http_client = _build_client()
        try:
            yield
        finally:
            application.state.http_client.close()
            close_pools()

    application = FastAPI(
        title="Mağaza Vitrini API",
        description="Yönetici simülasyon vitrini ve kupon modülü entegrasyon geçidi.",
        version="2.0.0",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
    )
    application.state.rate_limiter = limiter
    application.state.dsn_override = dsn_override
    application.state.kupon_url_override = kupon_url_override
    application.state.http_client = _build_client()

    application.add_middleware(
        SecurityAndObservabilityMiddleware,
        service_name="vitrin",
        rate_limiter=limiter,
    )

    def _coupon_module(request: Request, method: str, path: str, customer: str | None, body=None) -> tuple[int, bytes]:
        _, kupon_url, store_name, store_key = _runtime_settings(request)
        headers = {
            "Authorization": f"Bearer {store_name}.{store_key}",
            "Accept": "application/json",
            "X-Request-ID": getattr(request.state, "request_id", ""),
        }
        if customer:
            headers["X-Musteri-Kimligi"] = customer
        client: httpx.Client = request.app.state.http_client
        try:
            resp = client.request(method, kupon_url + path, json=body, headers=headers)
            return resp.status_code, resp.content
        except httpx.HTTPError:
            logger.exception("Kupon modülüne istek gönderilemedi (yol=%s)", path)
            return 503, json.dumps({"mesaj": "Kupon servisine şu an ulaşılamıyor."}).encode()

    @application.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        message = exc.detail if isinstance(exc.detail, str) else "İstek reddedildi."
        return JSONResponse({"mesaj": message}, status_code=exc.status_code, headers=exc.headers)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        return JSONResponse({"mesaj": "İstek okunamadı.", "detaylar": exc.errors()}, status_code=400)

    @application.exception_handler(AccountError)
    @application.exception_handler(StorefrontEventError)
    async def bad_request_handler(request: Request, exc: Exception):
        return JSONResponse({"mesaj": str(exc)}, status_code=400)

    @application.exception_handler(psycopg.Error)
    async def postgres_error_handler(request: Request, exc: psycopg.Error):
        req_id = getattr(request.state, "request_id", "-")
        logger.exception("Vitrin PostgreSQL hatası (istek_id=%s, yol=%s)", req_id, request.url.path)
        return JSONResponse({"mesaj": "Veritabanı işlemi şu an yapılamıyor."}, status_code=503)

    @application.get("/durum", tags=["Sağlık"])
    def health(request: Request):
        dsn, _, _, _ = _runtime_settings(request)
        return {"kayit": bool(dsn), "havuz": pool_stats(dsn) if dsn else {}}

    @application.get("/", include_in_schema=False)
    def root_redirect():
        return RedirectResponse(url="/magaza", status_code=302)

    for static_path, (filename, mime) in STATIC.items():
        file_path = FILES / filename

        def _make_static(target: Path, media_type: str):
            def _serve():
                return Response(content=target.read_bytes(), media_type=f"{media_type}; charset=utf-8")

            return _serve

        application.add_api_route(static_path, _make_static(file_path, mime), methods=["GET"], include_in_schema=False)

    @application.get("/gorseller/{filename}", include_in_schema=False)
    def product_image(filename: str):
        if not re.fullmatch(r"\d{1,20}\.jpg", filename):
            return JSONResponse({"mesaj": "Görsel bulunamadı."}, status_code=404)
        target = IMAGES / filename
        if not target.is_file():
            return JSONResponse({"mesaj": "Görsel bulunamadı."}, status_code=404)
        return FileResponse(target, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})

    @application.get("/oturum", tags=["Oturum"])
    def get_session(request: Request):
        dsn, _, _, _ = _runtime_settings(request)
        session = _current_session(request, dsn)
        if not session:
            return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
        status, data = _coupon_module(
            request,
            "GET",
            "/musteri-profil?" + urlencode({"musteri": session["musteri_id"]}),
            session["musteri_id"],
        )
        profile = json.loads(data) if status == 200 else {}
        response = JSONResponse(
            dict(
                session,
                yonetici=session["kullanici_adi"],
                ad_soyad=profile.get("ad_soyad"),
                profil_kaynagi=profile.get("profil_kaynagi"),
            )
        )
        if not request.cookies.get(CSRF_COOKIE):
            response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, new_csrf_token()))
        return response

    @application.get("/simulasyon-musteriler", tags=["Simülasyon"])
    def simulation_customers(request: Request, ara: str = "", limit: int = Query(default=12, ge=1, le=30)):
        dsn, _, _, _ = _runtime_settings(request)
        session = _current_session(request, dsn)
        if not session:
            return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
        with db_connect(dsn, row_factory=dict_row) as conn:
            rows = conn.execute(
                """
                SELECT k.musteri_id,
                       coalesce(p.ad_soyad, k.musteri_id) AS ad_soyad,
                       coalesce(p.profil_kaynagi, 'dmbgn') AS profil_kaynagi,
                       coalesce(p.uyelik_seviyesi, 'Standart') AS uyelik_seviyesi,
                       (SELECT count(*) FROM vtysp.vitrin_olaylari v
                        WHERE v.musteri_id=k.musteri_id)::int AS vitrin_davranis_sayisi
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
                """,
                {"ara": ara.strip(), "aktif": session["musteri_id"], "limit": limit},
            ).fetchall()
        return {"musteriler": list(rows)}

    @application.post("/giris", tags=["Oturum"])
    def login(payload: VitrinLoginRequest, request: Request):
        if not same_origin_ok(request):
            raise HTTPException(status_code=403, detail="İstek kaynağı (Origin) geçersiz.")
        email = payload.eposta.strip()
        if not EMAIL.fullmatch(email) or not payload.sifre:
            raise AccountError("Geçerli bir e-posta ve şifre girin.")
        dsn, _, _, _ = _runtime_settings(request)
        previous = _current_session(request, dsn)
        account = authenticate(dsn, email, payload.sifre, roles=("personel",))
        if not account:
            return JSONResponse({"mesaj": "E-posta veya şifre hatalı."}, status_code=401)
        return _signed_in_response(dsn, account, previous=previous)

    @application.post("/cikis", tags=["Oturum"])
    def logout(request: Request):
        dsn, _, _, _ = _runtime_settings(request)
        session = _current_session(request, dsn)
        if session:
            _check_csrf(request)
            with db_connect(dsn) as conn:
                conn.execute("UPDATE vtysp.vitrin_oturumlari SET bitis=now() WHERE oturum_id=%s", (session["oturum_id"],))
        response = JSONResponse({"durum": "cikis"})
        response.headers.append("Set-Cookie", session_cookie(COOKIE, "", 0))
        response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, "", 0))
        return response

    @application.post("/simulasyon", tags=["Simülasyon"])
    def switch_simulation(payload: SimulationSwitchRequest, request: Request):
        dsn, _, _, _ = _runtime_settings(request)
        session = _current_session(request, dsn)
        if not session:
            return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
        _check_csrf(request)
        return _signed_in_response(dsn, session, payload.model_dump(exclude_unset=True), previous=session)

    @application.post("/hareket-yukle", tags=["Simülasyon"])
    def upload_events(payload: ImportEventsRequest, request: Request):
        dsn, _, _, _ = _runtime_settings(request)
        session = _current_session(request, dsn)
        if not session:
            return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
        _check_csrf(request)
        return import_events(dsn, session, payload.hareketler)

    def _make_proxy_get(target_path: str):
        def _proxy_get(request: Request):
            dsn, _, _, _ = _runtime_settings(request)
            session = _current_session(request, dsn)
            if not session:
                return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
            params = list(request.query_params.multi_items())
            filtered = [(k, v) for k, v in params if k != "musteri"]
            filtered.append(("musteri", session["musteri_id"]))
            status, data = _coupon_module(
                request, "GET", target_path + "?" + urlencode(filtered), session["musteri_id"]
            )
            return Response(content=data, status_code=status, media_type="application/json; charset=utf-8")

        return _proxy_get

    for path in sorted(PROXY_GET):
        application.add_api_route(path, _make_proxy_get(path), methods=["GET"], tags=["Kupon Modülü Geçidi"])

    def _make_proxy_post(target_path: str):
        def _proxy_post(body: dict[str, Any], request: Request):
            dsn, _, _, _ = _runtime_settings(request)
            session = _current_session(request, dsn)
            if not session:
                return JSONResponse({"mesaj": "Yönetici girişi gerekli."}, status_code=401)
            _check_csrf(request)
            forward_body = dict(body)
            if target_path in ("/vitrin-olay", "/magaza-teklif-uret", "/hesabim", "/tanimli-kuponlar", "/vitrin-sepet-onayla"):
                forward_body["oturum_id"] = session["oturum_id"]
            if "musteri_id" in forward_body or target_path != "/teklif":
                forward_body["musteri_id"] = session["musteri_id"]
            status, data = _coupon_module(request, "POST", target_path, session["musteri_id"], forward_body)
            return Response(content=data, status_code=status, media_type="application/json; charset=utf-8")

        return _proxy_post

    for path in sorted(PROXY_POST):
        application.add_api_route(path, _make_proxy_post(path), methods=["POST"], tags=["Kupon Modülü Geçidi"])

    return application


app = create_app()
