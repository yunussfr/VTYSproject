"""Ürün ve kupon kataloğu uçları."""
from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from autokdd.katalog import coupon_page, form_catalog, product_detail, products
from panel.deps import authorize_access, get_dsn, require_staff

router = APIRouter(tags=["Katalog"])


@router.get("/katalog")
def get_form_catalog(request: Request, urunler: str = ""):
    require_staff(request)
    wanted = [item for item in urunler.split(",") if item][:50]
    return form_catalog(get_dsn(request), wanted)


@router.get("/urunler")
def list_products(
    request: Request,
    ara: str = "",
    sonra: str = "",
    limit: int = Query(default=24, ge=1, le=100),
    musteri: str = "",
    yalniz_uygun: str = "",
):
    authorize_access(request)
    only_eligible = yalniz_uygun in ("1", "true", "evet")
    eligible_customer = musteri if only_eligible else ""
    return products(get_dsn(request), ara.strip(), sonra, limit, eligible_customer)


@router.get("/urun")
def get_product(request: Request, urun: str = ""):
    authorize_access(request)
    found = product_detail(get_dsn(request), urun)
    if not found:
        return JSONResponse({"mesaj": "Ürün bulunamadı."}, status_code=404)
    return found


@router.get("/kuponlar")
def list_coupons(request: Request, urun: str = "", sonra: str = "", ara: str = "",
                 musteri: str = "", kume: int | None = Query(None, ge=0, le=2)):
    require_staff(request)
    return coupon_page(get_dsn(request), urun, sonra, ara.strip(), musteri, kume)


@router.post("/kuponlar/hazirla")
def prepare_coupons(request: Request, urun: str, musteri: str = "", kume: int | None = Query(None, ge=0, le=2)):
    require_staff(request)
    if bool(musteri) == (kume is not None):
        return JSONResponse({"mesaj": "Tek bir müşteri veya küme seçin."}, status_code=400)
    return coupon_page(get_dsn(request), urun, "", "", musteri, kume, prepare=True)
