"""Müşteri profili, müşteri uzayı, vitrin hareketleri, sepet ve sipariş uçları."""
from typing import Literal

from fastapi import APIRouter, Query, Request

from autokdd.musteri import (
    customer_predictions,
    customer_profile,
    generate_storefront_offer,
    save_customer_profile,
    storefront_offer_source,
)
from autokdd.teklif import accepted_offers, customer_page
from autokdd.uzay import customer_space
from autokdd.vitrin import (
    cart_removals,
    checkout_cart,
    customer_cart,
    customer_events,
    customer_orders,
    record_event,
    remove_cart_item,
)
from panel.deps import authorize_access, get_dsn, require_staff
from panel.schemas import (
    CartCheckoutRequest,
    CartRemoveRequest,
    CustomerProfileRequest,
    StorefrontEventRequest,
    StorefrontOfferRequest,
)

router = APIRouter(tags=["Müşteri ve Vitrin"])


@router.get("/musteriler")
def list_customers(request: Request, sonra: str = "", ara: str = ""):
    require_staff(request)
    return customer_page(get_dsn(request), sonra, ara.strip())


@router.get("/musteri-uzayi")
def get_customer_space(
    request: Request,
    limit: int = Query(default=300, ge=1, le=2000),
    min_weight: float = Query(default=0.60, ge=0.0, le=1.0),
    kume: str = "",
    ara: str = "",
    secili: str = "",
    gorunum: Literal["demo", "davranis"] = "demo",
):
    require_staff(request)
    return customer_space(get_dsn(request), limit, min_weight, kume, ara.strip(), secili, behavior=gorunum == "davranis")


@router.get("/musteri-profil")
def get_customer_profile(request: Request, musteri: str = "demo-musteri-001"):
    authorize_access(request)
    return customer_profile(get_dsn(request), musteri)


@router.get("/musteri-tahminleri")
def get_customer_predictions(request: Request, musteri: str = "demo-musteri-001"):
    require_staff(request)
    return customer_predictions(get_dsn(request), musteri)


@router.get("/magaza-teklifleri")
def get_storefront_offers(request: Request, musteri: str = "demo-musteri-001", urun: str = ""):
    authorize_access(request)
    return storefront_offer_source(get_dsn(request), musteri, urun)


@router.get("/musteri-atamalari")
def get_customer_assignments(request: Request, musteri: str = "demo-musteri-001"):
    authorize_access(request)
    return accepted_offers(get_dsn(request), musteri)


@router.get("/vitrin-hareketleri")
def get_storefront_events(request: Request, musteri: str = "demo-musteri-001"):
    require_staff(request)
    return customer_events(get_dsn(request), musteri)


@router.get("/vitrin-sepet")
def get_storefront_cart(request: Request, musteri: str = "demo-musteri-001"):
    authorize_access(request)
    return customer_cart(get_dsn(request), musteri)


@router.get("/vitrin-siparisleri")
def get_storefront_orders(request: Request, musteri: str = "demo-musteri-001", sonra: str = ""):
    authorize_access(request)
    cursor = int(sonra) if sonra.strip().isdigit() else None
    return customer_orders(get_dsn(request), musteri, cursor)


@router.get("/vitrin-sepet-gecmisi")
def get_cart_removals(request: Request, musteri: str = "demo-musteri-001", sonra: int | None = Query(None, gt=0)):
    authorize_access(request)
    return cart_removals(get_dsn(request), musteri, sonra)


@router.post("/vitrin-sepet-onayla")
def post_cart_checkout(payload: CartCheckoutRequest, request: Request):
    authorize_access(request, payload.model_dump())
    return checkout_cart(get_dsn(request), payload.musteri_id, [item.model_dump() for item in payload.satirlar], payload.oturum_id)


@router.post("/vitrin-olay")
def post_storefront_event(payload: StorefrontEventRequest, request: Request):
    body = payload.model_dump(exclude_unset=True)
    authorize_access(request, body)
    return record_event(get_dsn(request), body)


@router.post("/vitrin-sepetten-cikar")
def post_remove_cart_item(payload: CartRemoveRequest, request: Request):
    body = payload.model_dump()
    authorize_access(request, body)
    return remove_cart_item(get_dsn(request), payload.musteri_id.strip(), payload.urun_id.strip(), payload.adet)


@router.post("/hesabim")
def post_customer_self_profile(payload: CustomerProfileRequest, request: Request):
    body = payload.model_dump(exclude_unset=True)
    authorize_access(request, body)
    visit_id = body.pop("oturum_id", None)
    return save_customer_profile(get_dsn(request), body, kapsam="musteri", oturum_id=visit_id)


@router.post("/magaza-teklif-uret")
def post_storefront_offer(payload: StorefrontOfferRequest, request: Request):
    body = payload.model_dump(exclude_unset=True)
    authorize_access(request, body)
    return generate_storefront_offer(
        get_dsn(request),
        payload.musteri_id,
        payload.urun_id,
        visit=payload.oturum_id,
    )
