"""B05: demo offer selection and one explicit counteroffer per chain."""
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal
from threading import Lock
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from .elle import ROOT, validate

SQL = (ROOT / "sql/b05_adaylar.sql").read_text(encoding="utf-8")
PREVIEWS = OrderedDict()
LOCK = Lock()


class OfferError(ValueError):
    pass


def better(row, previous):
    discount, limit = row["indirim_tutari"], row["minimum_sepet_tutari"]
    old_discount, old_limit = previous["indirim_tutari"], previous["minimum_sepet_tutari"]
    return (row["para_birimi"] == previous["para_birimi"]
            and row["kombinasyon_id"] != previous["kombinasyon_id"]
            and discount >= old_discount and limit <= old_limit
            and (discount > old_discount or limit < old_limit))


def choose(rows, previous=None):
    pool = [r for r in rows if previous is None or better(r, previous)]
    if not pool:
        return None
    pool.sort(key=lambda r: (-r["skor"], r["indirim_tutari"], r["kombinasyon_id"], r["kupon_id"]))
    best = pool[0].copy()
    reason = "En yüksek skor"
    if len(pool) == 1:
        reason = "Tek uygun aday"
    elif best["skor"] == pool[1]["skor"]:
        reason = ("Eşit skorda düşük indirim maliyeti"
                  if best["indirim_tutari"] != pool[1]["indirim_tutari"]
                  else "Eşit skor ve maliyette sabit kombinasyon sırası")
    best.update(teklif_id=uuid4().hex, sira=2 if previous else 1, secim_gerekcesi=reason)
    return best


def preview_rows(batch, customer, product):
    if not isinstance(batch, dict) or validate(batch)["hatalar"] or not batch.get("teklif_kesimi"):
        raise OfferError("Önce demo partisini doğrulayın.")
    cutoff = datetime.fromisoformat(batch["teklif_kesimi"])
    for row in batch["satirlar"]:
        score = row.get("skor_bilgisi")
        if not score or row["musteri_id"] != customer or row["urun_id"] != product:
            continue
        if score.get("veri_kesimi") and datetime.fromisoformat(score["veri_kesimi"]) > cutoff:
            continue
        yield dict(row, parti_id=batch["parti_id"], skor=Decimal(str(score["skor"])),
                   tur=score["tur"], skor_kaynagi=score["skor_kaynagi"], model_kosu_id=score["kosu_id"],
                   indirim_tutari=Decimal(row["indirim_tutari"]),
                   minimum_sepet_tutari=Decimal(row["minimum_sepet_tutari"]))


def preview(action, request):
    if action == "ilk":
        rows = list(preview_rows(request.get("parti"), request.get("musteri_id"), request.get("urun_id")))
        offer = choose(rows)
    else:
        state = PREVIEWS.get(request["teklif_id"])
        if not state or state["closed"]:
            raise OfferError("Teklif kapanmış veya önizleme süresi dolmuş.")
        old, rows = state["offer"], state["rows"]
        if action == "ret":
            state["closed"] = old["sira"] == 2
            return None
        if old["sira"] != 1:
            raise OfferError("İkinci bir karşı teklif istenemez.")
        state["closed"] = True
        offer = choose(rows, old)
    if offer:
        PREVIEWS[offer["teklif_id"]] = dict(offer=offer, rows=rows, closed=False)
        if len(PREVIEWS) > 128:
            PREVIEWS.popitem(last=False)
    return offer


def stored(conn, action, request):
    previous = None
    if action == "ilk":
        scope = (request["parti_id"], request["musteri_id"], request["urun_id"])
    else:
        previous = conn.execute("""
            SELECT t.*, r.parti_id, r.musteri_id, r.urun_id, k.kombinasyon_id,
                   k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
            FROM demo.teklifler t
            JOIN demo.skorlar s USING (skor_id)
            JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
            JOIN demo.kombinasyonlar k USING (kombinasyon_id)
            JOIN demo.kampanyalar c USING (kampanya_id)
            WHERE t.teklif_id=%s FOR UPDATE OF t
        """, (request["teklif_id"],)).fetchone()
        if not previous or previous["karar"] == "kabul" or previous["yeni_teklif_istek_zamani"]:
            raise OfferError("Teklif bulunamadı veya akış kapandı.")
        if action == "yeni" and previous["sira"] != 1:
            raise OfferError("İkinci bir karşı teklif istenemez.")
        conn.execute("""
            UPDATE demo.teklifler SET karar='ret', karar_zamani=coalesce(karar_zamani, teklif_zamani),
                yeni_teklif_istek_zamani=CASE WHEN %s THEN coalesce(karar_zamani, teklif_zamani) END
            WHERE teklif_id=%s
        """, (action == "yeni", previous["teklif_id"]))
        if action == "ret":
            return None
        scope = (previous["parti_id"], previous["musteri_id"], previous["urun_id"])
    offer = choose(conn.execute(SQL, scope).fetchall(), previous)
    if offer:
        conn.execute("""
            INSERT INTO demo.teklifler
                (teklif_id, skor_id, onceki_teklif_id, sira, teklif_zamani, secim_gerekcesi)
            VALUES (%s,%s,%s,%s,%s,%s)
        """, (offer["teklif_id"], offer["skor_id"], previous and previous["teklif_id"],
              offer["sira"], offer["teklif_kesimi"], offer["secim_gerekcesi"]))
    return offer


def handle(request, dsn=None):
    action = request.get("islem")
    fields = ("parti_id", "musteri_id", "urun_id") if action == "ilk" else ("teklif_id",)
    if action not in ("ilk", "ret", "yeni") or any(
            not isinstance(request.get(k), str) or not request[k] for k in fields):
        raise OfferError("Geçersiz teklif isteği.")
    if dsn:
        with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
            offer = stored(conn, action, request)
    else:
        with LOCK:
            offer = preview(action, request)
    if not offer:
        return {"durum": "reddedildi" if action == "ret" else "aday_yok"}
    return {"durum": "teklif", "teklif": {
        key: str(value) if isinstance(value, (Decimal, datetime)) else value
        for key, value in offer.items() if key != "skor_bilgisi"
    }}
