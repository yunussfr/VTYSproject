"""Panel FastAPI bağımlılıkları: oturum, mağaza anahtarı, sahiplik ve CSRF denetimi."""
import hmac
import os
from typing import Any
from urllib.parse import parse_qs

from fastapi import HTTPException, Request

from autokdd.hesap import (
    batch_owners,
    check_store_key,
    offer_owner,
    read_session,
    validate_panel_session,
)
from panel.middleware import same_origin_ok

SESSION_COOKIE = "kupon_oturum"
CSRF_COOKIE = "kupon_csrf"

STORE_GET = {
    "/tanimli-kuponlar",
    "/urunler",
    "/urun",
    "/magaza-teklifleri",
    "/musteri-profil",
    "/musteri-atamalari",
    "/vitrin-sepet",
    "/vitrin-sepet-gecmisi",
    "/vitrin-siparisleri",
}
STORE_POST = {
    "/tanimli-kuponlar",
    "/vitrin-olay",
    "/magaza-teklif-uret",
    "/teklif",
    "/hesabim",
    "/vitrin-sepetten-cikar",
    "/vitrin-sepet-onayla",
}


def get_dsn(request: Request | None = None) -> str | None:
    if request is not None:
        override = getattr(request.app.state, "dsn_override", None)
        if override is not None:
            return override
    # panel.__main__.DSN testlerde patch edilebildiği için öncelikle oraya bakılır.
    import panel.__main__ as panel_main

    return panel_main.DSN


def read_verified_staff(request: Request) -> dict[str, Any] | None:
    token = request.cookies.get(SESSION_COOKIE, "")
    session = read_session(token, scope="panel")
    if not session or session.get("rol") != "personel":
        return None
    dsn = get_dsn(request)
    if not dsn:
        return session
    return validate_panel_session(dsn, session)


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


def _store_claims_ok(request: Request, dsn: str | None, body: dict[str, Any] | None) -> bool:
    """Mağaza isteğindeki bütün müşteri kimlikleri X-Musteri-Kimligi ile aynı mı?"""
    customer = (request.headers.get("x-musteri-kimligi") or "").strip()
    path = request.url.path
    if body is None:
        params = parse_qs(request.url.query, max_num_fields=12)
        if path in ("/urunler", "/urun") and not params.get("yalniz_uygun"):
            return True
        return bool(customer) and params.get("musteri", [""])[0] == customer
    if not customer or not isinstance(body, dict):
        return False
    claims: set[Any] = set()
    if "musteri_id" in body:
        claims.add(body.get("musteri_id"))
    batch = body.get("parti")
    if isinstance(batch, dict):
        claims.update(row.get("musteri_id") for row in batch.get("satirlar") or [] if isinstance(row, dict))
    if body.get("parti_id"):
        claims.update(batch_owners(dsn, body["parti_id"]))
    if body.get("teklif_id") is not None:
        claims.add(offer_owner(dsn, body["teklif_id"]))
    return claims == {customer}


def require_staff(request: Request) -> dict[str, Any]:
    """Yalnızca geçerli personel oturumuna izin verir; POST isteklerinde CSRF doğrular."""
    if request.headers.get("authorization"):
        raise HTTPException(status_code=403, detail="Mağaza anahtarı bu işlem için yetkili değil.")
    staff = read_verified_staff(request)
    if not staff:
        raise HTTPException(status_code=401, detail="Oturum açın.")
    _check_csrf(request)
    return staff


def authorize_access(request: Request, body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Personel oturumu VEYA izinli mağaza anahtarı + müşteri sahipliği kontrolü."""
    dsn = get_dsn(request)
    auth_header = request.headers.get("authorization")
    if auth_header:
        allowed = STORE_POST if body is not None or request.method != "GET" else STORE_GET
        if request.url.path not in allowed:
            raise HTTPException(status_code=403, detail="Mağaza anahtarı bu işlem için yetkili değil.")
        if not check_store_key(dsn, auth_header):
            raise HTTPException(
                status_code=401,
                detail="Mağaza anahtarı geçersiz.",
                headers={"WWW-Authenticate": 'Bearer realm="kupon-modulu"'},
            )
        if not _store_claims_ok(request, dsn, body):
            raise HTTPException(status_code=403, detail="İstek, oturumu açık müşteriye ait değil.")
        return {"tur": "magaza", "musteri_id": (request.headers.get("x-musteri-kimligi") or "").strip()}
    staff = read_verified_staff(request)
    if not staff:
        raise HTTPException(status_code=401, detail="Oturum açın.")
    _check_csrf(request)
    return {"tur": "personel", "personel": staff}
