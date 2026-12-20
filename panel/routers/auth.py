"""Kimlik doğrulama, iptal edilebilir panel oturumu ve durum uçları."""
import os

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse

from autokdd.db import pool_stats
from autokdd.hesap import (
    EMAIL,
    authenticate,
    csrf_cookie,
    issue_session,
    new_csrf_token,
    open_panel_session,
    revoke_panel_session,
    session_cookie,
)
from panel.deps import CSRF_COOKIE, SESSION_COOKIE, _check_csrf, get_dsn, read_verified_staff
from panel.middleware import same_origin_ok
from panel.schemas import LoginRequest, StatusResponse

router = APIRouter(tags=["Kimlik ve Oturum"])

VITRIN_URL = os.environ.get("VTYS_VITRIN_URL", "http://127.0.0.1:8031").rstrip("/")


@router.get("/durum", response_model=StatusResponse)
def health_status(request: Request):
    dsn = get_dsn(request)
    return {"kayit": bool(dsn), "havuz": pool_stats(dsn) if dsn else {}}


@router.get("/oturum")
def current_session(request: Request):
    session = read_verified_staff(request)
    if not session:
        return JSONResponse({"mesaj": "Oturum yok."}, status_code=401)
    response = JSONResponse(session)
    if not request.cookies.get(CSRF_COOKIE):
        response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, new_csrf_token()))
    return response


@router.get("/magaza", include_in_schema=False)
def redirect_to_storefront(request: Request):
    target = VITRIN_URL + "/magaza"
    if request.url.query:
        target += "?" + request.url.query
    return RedirectResponse(url=target, status_code=302)


@router.post("/giris")
def login(payload: LoginRequest, request: Request):
    if not same_origin_ok(request):
        raise HTTPException(status_code=403, detail="İstek kaynağı (Origin) geçersiz.")
    username = payload.kullanici_adi.strip()
    if not EMAIL.fullmatch(username) or not payload.sifre:
        return JSONResponse({"mesaj": "Geçerli bir e-posta ve şifre girin."}, status_code=400)
    dsn = get_dsn(request)
    account = authenticate(dsn, username, payload.sifre, roles=("personel",))
    if not account:
        return JSONResponse({"mesaj": "Kullanıcı adı veya şifre hatalı."}, status_code=401)
    session_id = open_panel_session(dsn, account["kullanici_adi"]) if dsn else None
    account_with_session = dict(account, oturum_id=session_id)
    token = issue_session(account_with_session, scope="panel")
    csrf = new_csrf_token()
    response = JSONResponse(account_with_session)
    response.headers.append("Set-Cookie", session_cookie(SESSION_COOKIE, token))
    response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, csrf))
    return response


@router.post("/cikis")
def logout(request: Request):
    session = read_verified_staff(request)
    if session:
        _check_csrf(request)
        dsn = get_dsn(request)
        if dsn and session.get("oturum_id"):
            revoke_panel_session(dsn, session["oturum_id"])
    response = JSONResponse({"durum": "cikis"})
    response.headers.append("Set-Cookie", session_cookie(SESSION_COOKIE, "", 0))
    response.headers.append("Set-Cookie", csrf_cookie(CSRF_COOKIE, "", 0))
    return response
