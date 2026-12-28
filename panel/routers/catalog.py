"""Ürün ve kupon kataloğu uçları."""
from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from autokdd.katalog import (
    categories,
    category_coupons,
    coupon_page,
    form_catalog,
    gold_candidates,
    product_detail,
    products,
    set_gold_candidate,
)
from panel.deps import authorize_access, get_dsn, require_staff
from panel.schemas import GoldCandidateToggleRequest

router = APIRouter(tags=["Katalog"])


@router.get("/katalog")
def get_form_catalog(request: Request, urunler: str = ""):
    require_staff(request)
    wanted = [item for item in urunler.split(",") if item][:50]
    return form_catalog(get_dsn(request), wanted)


@router.get("/kategoriler")
def list_categories(request: Request):
    authorize_access(request)
    return {"kategoriler": categories(get_dsn(request))}


@router.get("/urunler")
def list_products(
    request: Request,
    ara: str = "",
    sonra: str = "",
    limit: int = Query(default=24, ge=1, le=100),
    musteri: str = "",
    yalniz_uygun: str = "",
    kategori: str = "",
    tekil_ad: bool = False,
):
    authorize_access(request)
    only_eligible = yalniz_uygun in ("1", "true", "evet")
    eligible_customer = musteri if only_eligible else ""
    return products(get_dsn(request), ara, sonra, limit, eligible_customer, kategori, unique_names=tekil_ad)


@router.get("/urun")
def get_product(request: Request, urun: str = ""):
    authorize_access(request)
    found = product_detail(get_dsn(request), urun)
    if not found:
        return JSONResponse({"mesaj": "Ürün bulunamadı."}, status_code=404)
    return found


@router.get("/kuponlar")
def list_coupons(request: Request, urun: str = "", sonra: str = "", ara: str = "",
                 musteri: str = "", kume: int | None = Query(None, ge=0, le=2),
                 kategori: str = "", genel: str = ""):
    require_staff(request)
    if (kategori or genel in ("1", "true")) and not urun:
        return category_coupons(get_dsn(request), kategori.strip(), sonra, ara.strip())
    return coupon_page(get_dsn(request), urun, sonra, ara.strip(), musteri, kume)


@router.post("/kuponlar/hazirla")
def prepare_coupons(request: Request, urun: str, musteri: str = "", kume: int | None = Query(None, ge=0, le=2)):
    require_staff(request)
    if bool(musteri) == (kume is not None):
        return JSONResponse({"mesaj": "Tek bir müşteri veya küme seçin."}, status_code=400)
    return coupon_page(get_dsn(request), urun, "", "", musteri, kume, prepare=True)


@router.post("/altin-adaylar")
def prepare_gold_candidates(request: Request, urun: str = ""):
    require_staff(request)
    return {"kuponlar": gold_candidates(get_dsn(request), urun)}


@router.post("/altin-adaylar/durum")
def toggle_gold_candidate(request: Request, payload: GoldCandidateToggleRequest):
    require_staff(request)
    try:
        return set_gold_candidate(get_dsn(request), payload.kupon_id, payload.altin_aday)
    except ValueError as exc:
        return JSONResponse({"mesaj": str(exc)}, status_code=400)
