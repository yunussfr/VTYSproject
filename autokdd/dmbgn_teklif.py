"""Kaynakta bulunan oturumlar için sabit DMBGN modeliyle teklif hazırlama."""
import json
import math
import os
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row

from .demo import process
from .dmbgn_kaynak import ARCHIVE_ID
from .elle import validate
from .katalog import validation_catalog

RUN = "bebfb57bfab2da18"
SOURCE = "DMBGN/0ffe9f30"
ISTANBUL = ZoneInfo("Europe/Istanbul")


class ModelOfferError(ValueError):
    pass


class ModelUnavailable(RuntimeError):
    pass


def eligible_coupons(dsn, customer, product, after="", search="", coupons=None, limit=21):
    if not dsn or not customer or not product:
        return []
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        return conn.execute("""
          SELECT uc.urun_id, u.ad AS urun_adi, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                 k.indirim_tutari::text, k.minimum_sepet_tutari::text, c.para_birimi,
                 c.aktif, q.atanabilir, o.oturum_id, o.kaynak_musteri_id,
                 o.kaynak_kupon_id, o.toplama_sirasi, o.veri_bolumu,
                 (SELECT count(DISTINCT xr.musteri_id) FROM demo.atamalar a
                    JOIN demo.teklifler t USING (teklif_id) JOIN demo.skorlar xs USING (skor_id)
                    JOIN demo.parti_satirlari xr USING (parti_id,satir_anahtari)
                    WHERE xr.kombinasyon_id=k.kombinasyon_id) AS atanan_musteri
          FROM demo.urun_kombinasyonlari uc JOIN demo.urunler u USING (urun_id)
          JOIN demo.kombinasyonlar k USING (kombinasyon_id)
          JOIN demo.kampanyalar c USING (kampanya_id)
          JOIN demo.kuponlar q USING (kombinasyon_id)
          JOIN LATERAL (
            SELECT s.* FROM demo.dmbgn_kaynak_oturumlari s
            WHERE s.arsiv_id=%(archive)s AND s.musteri_id=%(customer)s
              AND s.kaynak_kupon_id=q.kaynak_kupon_id AND s.kampanya=c.kaynak_kampanya_id
              AND s.minimum_sepet=k.minimum_sepet_tutari AND s.indirim=k.indirim_tutari
              AND EXISTS (SELECT 1 FROM demo.dmbgn_kaynak_davranislari d
                WHERE d.arsiv_id=s.arsiv_id AND d.oturum_id=s.oturum_id AND d.asama='bef'
                  AND d.sira <= 10 AND d.davranis_sirasi < s.toplama_sirasi)
            ORDER BY s.toplama_sirasi DESC, s.oturum_id LIMIT 1
          ) o ON true
          WHERE uc.urun_id=%(product)s AND q.kupon_id > %(after)s
            AND (%(coupons)s::text[] IS NULL OR q.kupon_id=ANY(%(coupons)s))
            AND (strpos(lower(q.kupon_id), lower(%(search)s)) > 0 OR
                 strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
            AND NOT EXISTS (SELECT 1 FROM demo.atamalar a JOIN demo.teklifler t USING (teklif_id)
                JOIN demo.skorlar x USING (skor_id) JOIN demo.parti_satirlari r USING (parti_id,satir_anahtari)
                WHERE r.musteri_id=%(customer)s AND r.kupon_id=q.kupon_id)
          ORDER BY q.kupon_id LIMIT %(limit)s
        """, dict(archive=ARCHIVE_ID, customer=customer, product=product, after=after, search=search,
                  coupons=coupons, limit=limit)).fetchall()


def coupon_page(dsn, customer, product, after, search):
    rows = eligible_coupons(dsn, customer, product, after=after, search=search)
    return {"kuponlar": rows[:20], "sonraki": rows[19]["kupon_id"] if len(rows) > 20 else None}


def score_sessions(sessions):
    url = os.environ.get("VTYS_DMBGN_URL", "http://dmbgn-model:8040").rstrip("/") + "/tahmin"
    request = Request(url, data=json.dumps({"oturumlar": sessions}).encode(), method="POST",
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=180) as response:
            payload = json.load(response)
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise ModelUnavailable("Model servisi hazır değil. Biraz sonra yeniden deneyin.") from exc
    if not isinstance(payload, dict) or payload.get("model_kosu_id") != RUN:
        raise ModelUnavailable("Model servisi beklenen model sürümünü döndürmedi.")
    return payload


def score_batch(dsn, batch, scorer=score_sessions):
    if not dsn:
        raise ModelUnavailable("Model teklifi için PostgreSQL bağlantısı gerekli.")
    if not isinstance(batch, dict) or batch.get("kaynak") != "elle" or not isinstance(batch.get("satirlar"), list):
        raise ModelOfferError("Teklif bilgileri geçersiz.")
    rows = batch["satirlar"]
    if not 1 <= len(rows) <= 100 or any(not isinstance(row, dict) or "skor_bilgisi" in row or "dmbgn_esleme" in row for row in rows):
        raise ModelOfferError("Yalnız seçilen kaynak kuponlar değerlendirilebilir.")
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        checked = validate(batch, validation_catalog(conn))
    if checked["durum"] != "dogrulandi":
        raise ModelOfferError("Kupon bilgileri veya geçerlilik tarihleri geçersiz.")
    customers, products = {row["musteri_id"] for row in rows}, {row["urun_id"] for row in rows}
    if len(customers) != 1 or len(products) != 1:
        raise ModelOfferError("Teklif tek müşteri ve ürün içermeli.")
    customer, product = next(iter(customers)), next(iter(products))
    cutoff = datetime.fromisoformat(batch["teklif_kesimi"])
    now = datetime.now(ISTANBUL)
    if cutoff.astimezone(ISTANBUL).date() < now.date():
        raise ModelOfferError("Geçmiş bir gün için yeni model teklifi oluşturulamaz.")
    selected = [row["kupon_id"] for row in rows]
    available = eligible_coupons(dsn, customer, product, coupons=selected, limit=100)
    by_coupon = {row["kupon_id"]: row for row in available}
    if len(selected) != len(set(selected)) or set(selected) != set(by_coupon):
        raise ModelOfferError("Seçilen kuponların model girdileri artık uygun değil. Listeyi yenileyin.")
    sessions = [by_coupon[row["kupon_id"]]["oturum_id"] for row in rows]
    response = scorer(sessions)
    scores = response.get("tahminler")
    if not isinstance(scores, list) or len(scores) != len(sessions):
        raise ModelUnavailable("Model eksik sonuç döndürdü.")
    try:
        produced = datetime.fromisoformat(response["skor_zamani"])
        if produced.utcoffset() is None or produced > datetime.now(timezone.utc):
            raise ValueError
        if cutoff.astimezone(ISTANBUL).date() == now.date():
            batch = dict(batch, teklif_kesimi=datetime.now(ISTANBUL).isoformat())
            cutoff = datetime.fromisoformat(batch["teklif_kesimi"])
        if produced > cutoff:
            raise ValueError
        live = {}
        for row, predicted in zip(rows, scores):
            origin = by_coupon[row["kupon_id"]]
            if (predicted["oturum_id"] != origin["oturum_id"] or
                predicted["kaynak_musteri_id"] != origin["kaynak_musteri_id"] or
                predicted["kaynak_kupon_id"] != origin["kaynak_kupon_id"] or
                predicted["kaynak_toplama_sirasi"] != origin["toplama_sirasi"]):
                raise ValueError
            probability = float(predicted["skor"])
            if not math.isfinite(probability) or not 0 <= probability <= 1:
                raise ValueError
            live[row["satir_anahtari"]] = dict(skor=probability, tur="sabit_dmbgn",
                skor_hedefi="voucher_redeemed_if_collected", skor_kaynagi=SOURCE, kosu_id=RUN,
                skor_zamani=produced, veri_kesimi=None, kaynak_toplama_sirasi=origin["toplama_sirasi"],
                kaynak_oturum_id=origin["oturum_id"])
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ModelUnavailable("Modelin döndürdüğü skor veya kaynak eşleşmesi geçersiz.") from exc
    result = process([batch], dsn, live_scores={batch["parti_id"]: live})[0]
    if result["durum"] != "dogrulandi" or not result.get("kaydedildi"):
        raise ModelOfferError("Teklif kaydedilemedi. Kuponları yeniden seçin.")
    return {"parti": batch, "sonuc": result, "veri_turu": "kaynak_oturumu_yeniden_puanlama"}
