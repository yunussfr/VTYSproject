"""Teklif, DMBGN skorlama, küme teklifleri ve puan kutusu uçları."""
from typing import Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from autokdd.demo import process
from autokdd.dmbgn_teklif import (
    coupon_page as dmbgn_coupon_page,
    eligible_samples,
    live_input_readiness,
    model_status,
    preview_cluster_scores,
    preview_customer_scope,
    preview_history,
    save_preview,
    score_batch,
)
from autokdd.kapsamli_kupon import create_scoped_coupons, deactivate_scoped_coupon
from autokdd.kume_teklif import accepted_cluster_offers, cluster_offer, cluster_predictions, coupon_history
from autokdd.puan import decide, inbox
from autokdd.teklif import archive_options, handle
from autokdd.uretici import generate
from panel.deps import authorize_access, get_dsn, require_staff
from panel.schemas import (
    CandidatePreviewRequest,
    ClusterCandidatePreviewRequest,
    ClusterOfferRequest,
    DmbgnScoreRequest,
    GenerateRequest,
    InboxActionRequest,
    ManualBatchRequest,
    OfferActionRequest,
    ScopedCouponRequest,
)

router = APIRouter(tags=["Teklifler ve Model"])


@router.get("/autokdd/dmbgn")
def get_archive_options(request: Request, musteri: str = "demo-musteri-001"):
    require_staff(request)
    return archive_options(get_dsn(request), musteri)


@router.get("/dmbgn/durum")
def get_model_status(request: Request):
    require_staff(request)
    return model_status(get_dsn(request))


@router.get("/dmbgn/uygun-kuponlar")
def get_dmbgn_coupons(
    request: Request,
    musteri: str = "demo-musteri-001",
    urun: str = "",
    sonra: str = "",
    ara: str = "",
):
    require_staff(request)
    return dmbgn_coupon_page(get_dsn(request), musteri, urun, sonra, ara.strip())


@router.get("/dmbgn/ornek-musteriler")
def get_eligible_samples(request: Request, urun: str = "demo-urun-001"):
    require_staff(request)
    return eligible_samples(get_dsn(request), urun)


@router.get("/dmbgn/canli-girdi")
def get_live_input_readiness(
    request: Request,
    musteri: str = "demo-musteri-001",
    urun: str = "",
    kupon: str = "",
):
    require_staff(request)
    return live_input_readiness(get_dsn(request), musteri, urun, kupon)


@router.get("/tanimli-kuponlar")
def get_inbox(request: Request, musteri: str = "demo-musteri-001", urun: str = ""):
    authorize_access(request)
    return inbox(get_dsn(request), musteri, urun)


@router.get("/kabul-edilen-kume-teklifleri")
def get_accepted_cluster_offers(request: Request):
    require_staff(request)
    return accepted_cluster_offers(get_dsn(request))


@router.get("/kume-tahminleri")
def get_cluster_predictions(request: Request, kume: int | None = Query(None, ge=0, le=2), haric_urun: str = ""):
    require_staff(request)
    return cluster_predictions(get_dsn(request), kume, excluded_product=haric_urun)


@router.get("/kupon-gecmisi")
def get_coupon_history(
    request: Request,
    musteri: str = "",
    kapsam: Literal["", "kisi", "kume", "kural", "tum"] = "",
    kategori: str = Query("", max_length=200),
    kume: int | None = Query(None, ge=0, le=32767),
    sirala: Literal["kisi", "kabul", "son"] = "kisi",
    ayrinti: bool = False,
):
    require_staff(request)
    try:
        return coupon_history(get_dsn(request), musteri, kapsam, category=kategori, cluster=kume,
                              sort=sirala, detailed=ayrinti)
    except ValueError as exc:
        return JSONResponse({"mesaj": str(exc)}, status_code=400)


@router.post("/kapsamli-kupon")
def post_scoped_coupon(payload: ScopedCouponRequest, request: Request):
    require_staff(request)
    try:
        return create_scoped_coupons(get_dsn(request), payload.model_dump())
    except ValueError as exc:
        return JSONResponse({"mesaj": str(exc)}, status_code=400)


@router.post("/kapsamli-kupon/{kural_id}/pasif")
def post_deactivate_scoped_coupon(kural_id: str, request: Request):
    require_staff(request)
    try:
        return deactivate_scoped_coupon(get_dsn(request), kural_id)
    except ValueError as exc:
        return JSONResponse({"mesaj": str(exc)}, status_code=404)


@router.post("/dmbgn/teklif-uret")
def post_dmbgn_score(payload: DmbgnScoreRequest, request: Request):
    require_staff(request)
    return score_batch(get_dsn(request), payload.model_dump(exclude_none=True))


@router.post("/dmbgn/aday-puanla")
def post_dmbgn_preview(payload: CandidatePreviewRequest, request: Request):
    require_staff(request)
    body = payload.model_dump()
    dsn = get_dsn(request)
    result = preview_customer_scope(dsn, body["musteri_id"], body["adaylar"], body["kategori_adi"])
    return save_preview(dsn, result, body["kategori_adi"])


@router.post("/dmbgn/kume-aday-puanla")
def post_dmbgn_cluster_preview(payload: ClusterCandidatePreviewRequest, request: Request):
    require_staff(request)
    dsn = get_dsn(request)
    result = preview_cluster_scores(
        dsn, payload.kume, [item.model_dump() for item in payload.adaylar],
        category=payload.kategori_adi,
    )
    return save_preview(dsn, result, payload.kategori_adi)


@router.get("/dmbgn/aday-tahmin-gecmisi")
def get_preview_history(request: Request, musteri: str | None = Query(None, min_length=1, max_length=120),
                        kume: int | None = Query(None, ge=0, le=32767), sonra: int | None = Query(None, gt=0),
                        kategori: str = Query("", max_length=200)):
    require_staff(request)
    return preview_history(get_dsn(request), musteri, kume, sonra, category=kategori)


@router.post("/tanimli-kuponlar")
def post_inbox_action(payload: InboxActionRequest, request: Request):
    body = payload.model_dump(exclude_none=True)
    auth = authorize_access(request, body)
    return decide(get_dsn(request), body, auth["tur"] == "magaza")


@router.post("/kume-teklif")
def post_cluster_offer(payload: ClusterOfferRequest, request: Request):
    require_staff(request)
    if payload.islem not in ("kabul", "ret"):
        return JSONResponse({"mesaj": "Yeni küme kuponunu Kupon girişi ekranından kategori seçerek tanımlayın."},
                            status_code=400)
    try:
        return cluster_offer(get_dsn(request), payload.model_dump(exclude_none=True))
    except ValueError as exc:
        return JSONResponse({"mesaj": str(exc)}, status_code=400)


@router.post("/teklif")
def post_offer_action(payload: OfferActionRequest, request: Request):
    body = payload.model_dump(exclude_none=True)
    authorize_access(request, body)
    return handle(body, get_dsn(request))


@router.post("/autokdd/uret")
def post_generate_batches(payload: GenerateRequest, request: Request):
    require_staff(request)
    batches = generate(payload.tohum)
    results = process(batches, get_dsn(request))
    return {"partiler": batches, "sonuclar": results}


@router.post("/autokdd/dogrula")
def post_manual_batch(payload: ManualBatchRequest, request: Request):
    require_staff(request)
    batch = payload.model_dump()
    if batch.get("kaynak") != "elle" or "uretici" in batch:
        return JSONResponse({"mesaj": "Bu adres yalnız elle giriş içindir."}, status_code=400)
    return process([batch], get_dsn(request))[0]
