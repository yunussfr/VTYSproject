"""Kaynakta bulunan oturumlar için sabit DMBGN modeliyle teklif hazırlama."""
import json
import math
import os
import threading
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import psycopg
from autokdd.db import connect as db_connect
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .demo import process
from .dmbgn_kaynak import ARCHIVE_ID
from .elle import validate
from .katalog import validation_catalog

RUN = "bebfb57bfab2da18"
SOURCE = "DMBGN/0ffe9f30"
ISTANBUL = ZoneInfo("Europe/Istanbul")
_PROBE_SLOTS = threading.BoundedSemaphore(4)


class ModelOfferError(ValueError):
    pass


class ModelUnavailable(RuntimeError):
    pass


def _status_timeout(timeout=None):
    if timeout is not None:
        return max(0.05, float(timeout))
    raw = os.environ.get("VTYS_DMBGN_STATUS_TIMEOUT", "1.0")
    try:
        value = float(raw)
    except ValueError:
        return 1.0
    return max(0.05, value) if math.isfinite(value) else 1.0


def _probe_model_service(url, timeout):
    """Model durum ucunu DNS çözümlemesi dahil katı zaman aşımıyla sorgular."""
    if not _PROBE_SLOTS.acquire(blocking=False):
        return False, None
    done = threading.Event()
    result = [False, None]

    def worker():
        try:
            with urlopen(url, timeout=timeout) as response:
                payload = json.load(response)
            if isinstance(payload, dict):
                result[0] = bool(payload.get("hazir")) and payload.get("model") == RUN
                result[1] = payload.get("model")
        except (HTTPError, URLError, TimeoutError, OSError, ValueError):
            result[0] = False
        finally:
            done.set()
            _PROBE_SLOTS.release()

    threading.Thread(target=worker, name="dmbgn-status-probe", daemon=True).start()
    if done.wait(timeout):
        return result[0], result[1]
    return False, None


def model_status(dsn, timeout=None):
    """PostgreSQL kaynak arşivi ve sabit ağırlıklı DMBGN servisinin durumunu döndürür."""
    archive = None
    if dsn:
        with db_connect(dsn, row_factory=dict_row) as conn:
            archive = conn.execute("""
                SELECT arsiv_id,
                       oturum_satir_sayisi AS oturum_sayisi,
                       davranis_satir_sayisi AS davranis_sayisi,
                       urun_satir_sayisi AS urun_sayisi,
                       aktarim_zamani
                FROM kaynak.dmbgn_arsiv WHERE arsiv_id=%s
            """, (ARCHIVE_ID,)).fetchone()
    url = os.environ.get("VTYS_DMBGN_URL", "http://dmbgn-model:8040").rstrip("/") + "/durum"
    service_ready, service_model = _probe_model_service(url, _status_timeout(timeout))
    return {
        "hazir": bool(archive) and service_ready,
        "kaynak_arsiv_yuklu": bool(archive),
        "arsiv": None if not archive else {
            "arsiv_id": archive["arsiv_id"],
            "oturum_sayisi": int(archive["oturum_sayisi"]),
            "davranis_sayisi": int(archive["davranis_sayisi"]),
            "urun_sayisi": int(archive["urun_sayisi"]),
            "aktarim_zamani": archive["aktarim_zamani"].isoformat(),
        },
        "model_servisi_hazir": service_ready,
        "model_kosu_id": service_model or RUN,
    }


def eligible_coupons(dsn, customer, product, after="", search="", coupons=None, limit=21):
    if not dsn or not customer or not product:
        return []
    with db_connect(dsn, row_factory=dict_row) as conn:
        return conn.execute("""
          SELECT uc.urun_id, u.ad AS urun_adi, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                 k.indirim_tutari::text, k.minimum_sepet_tutari::text, c.para_birimi,
                 c.aktif, q.atanabilir, o.oturum_id, o.kaynak_musteri_id,
                 q.kaynak_kupon_id, o.toplama_sirasi, o.veri_bolumu, live.hazir AS canli,
                 (SELECT count(DISTINCT xr.musteri_id) FROM vtysp.atamalar a
                    JOIN vtysp.teklifler t USING (teklif_id) JOIN vtysp.skorlar xs USING (skor_id)
                    JOIN vtysp.parti_satirlari xr USING (parti_id,satir_anahtari)
                    WHERE xr.kombinasyon_id=k.kombinasyon_id) AS atanan_musteri
          FROM vtysp.urun_kombinasyonlari uc JOIN vtysp.urunler u USING (urun_id)
          JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
          JOIN vtysp.kampanyalar c USING (kampanya_id)
          JOIN vtysp.kuponlar q USING (kombinasyon_id)
          CROSS JOIN (SELECT EXISTS (SELECT FROM vtysp.model_davranislari
                                     WHERE musteri_id=%(customer)s) AS hazir) live
          LEFT JOIN LATERAL (
            SELECT s.session_id AS oturum_id,
                   s.user_id AS kaynak_musteri_id,
                   s.voucher_collect_time AS toplama_sirasi,
                   s.dtype AS veri_bolumu
            FROM kaynak.dmbgn_ham_oturumlar s
            JOIN vtysp.kullanicilar m ON m.kaynak='dmbgn' AND m.kaynak_kullanici_id=s.user_id
            WHERE s.arsiv_id=%(archive)s AND m.musteri_id=%(customer)s
              AND s.promotion_id=q.kaynak_kupon_id AND s.campaign_name=c.kaynak_kampanya_id
              AND s.voucher_min_spend=k.minimum_sepet_tutari AND s.voucher_discount=k.indirim_tutari
              AND EXISTS (SELECT 1 FROM kaynak.dmbgn_ham_davranislar d
                WHERE d.arsiv_id=s.arsiv_id AND d.session_id=s.session_id AND d.type='bef'
                  AND d.rk <= 10 AND d.action_time < s.voucher_collect_time)
            ORDER BY s.voucher_collect_time DESC, s.session_id LIMIT 1
          ) o ON NOT live.hazir
          WHERE uc.urun_id=%(product)s AND q.kupon_id > %(after)s
            AND (o.oturum_id IS NOT NULL OR (live.hazir AND q.kaynak_kupon_id ~ '^[0-9]+$'))
            AND (%(coupons)s::text[] IS NULL OR q.kupon_id=ANY(%(coupons)s))
            AND (strpos(lower(q.kupon_id), lower(%(search)s)) > 0 OR
                 strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
            AND q.kupon_id NOT IN (SELECT kupon_id FROM vtysp.dolu_kuponlar(%(customer)s))
          ORDER BY q.kupon_id LIMIT %(limit)s
        """, dict(archive=ARCHIVE_ID, customer=customer, product=product, after=after, search=search,
                  coupons=coupons, limit=limit)).fetchall()


def eligible_samples(dsn, product="demo-urun-001", limit=6):
    """Kaynakta uygun oturumu ve teklif öncesi davranışı olan örnek müşterileri listeler."""
    if not dsn:
        return []
    product = (product or "demo-urun-001").strip()
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute("""
            SELECT m.musteri_id, count(DISTINCT q.kupon_id) AS uygun_kupon_sayisi
            FROM vtysp.urun_kombinasyonlari uc
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            JOIN vtysp.kuponlar q USING (kombinasyon_id)
            JOIN kaynak.dmbgn_ham_oturumlar s
              ON s.arsiv_id = %(archive)s
             AND s.promotion_id = q.kaynak_kupon_id
             AND s.campaign_name = c.kaynak_kampanya_id
             AND s.voucher_min_spend = k.minimum_sepet_tutari
             AND s.voucher_discount = k.indirim_tutari
            JOIN vtysp.kullanicilar m
              ON m.kaynak = 'dmbgn' AND m.kaynak_kullanici_id = s.user_id
            WHERE uc.urun_id = %(product)s AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
              AND EXISTS (SELECT 1 FROM kaynak.dmbgn_ham_davranislar d
                          WHERE d.arsiv_id = s.arsiv_id AND d.session_id = s.session_id
                            AND d.type = 'bef' AND d.rk <= 10 AND d.action_time < s.voucher_collect_time)
            GROUP BY m.musteri_id
            ORDER BY (m.musteri_id IN ('demo-musteri-001', 'dmbgn-11850')) DESC,
                     count(DISTINCT q.kupon_id) DESC, m.musteri_id
            LIMIT %(limit)s
        """, dict(archive=ARCHIVE_ID, product=product, limit=limit)).fetchall()
    return [{"musteri_id": r["musteri_id"], "uygun_kupon_sayisi": int(r["uygun_kupon_sayisi"])} for r in rows]


def coupon_page(dsn, customer, product, after, search):
    rows = eligible_coupons(dsn, customer, product, after=after, search=search)
    return {"kuponlar": rows[:20], "sonraki": rows[19]["kupon_id"] if len(rows) > 20 else None}


def score_sessions(sessions):
    return _predict({"oturumlar": sessions})


def _predict(payload):
    url = os.environ.get("VTYS_DMBGN_URL", "http://dmbgn-model:8040").rstrip("/") + "/tahmin"
    request = Request(url, data=json.dumps(payload).encode(), method="POST",
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=180) as response:
            payload = json.load(response)
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise ModelUnavailable("Model servisi hazır değil. Biraz sonra yeniden deneyin.") from exc
    if not isinstance(payload, dict) or payload.get("model_kosu_id") != RUN:
        raise ModelUnavailable("Model servisi beklenen model sürümünü döndürmedi.")
    return payload


def score_batch(dsn, batch, scorer=score_sessions, visit=None):
    if not dsn:
        raise ModelUnavailable("Model teklifi için PostgreSQL bağlantısı gerekli.")
    if not isinstance(batch, dict) or batch.get("kaynak") != "elle" or not isinstance(batch.get("satirlar"), list):
        raise ModelOfferError("Teklif bilgileri geçersiz.")
    rows = batch["satirlar"]
    if not 1 <= len(rows) <= 100 or any(not isinstance(row, dict) or "skor_bilgisi" in row or "dmbgn_esleme" in row for row in rows):
        raise ModelOfferError("Yalnız seçilen kaynak kuponlar değerlendirilebilir.")
    requested_products = {row["urun_id"] for row in rows if isinstance(row.get("urun_id"), str)}
    with db_connect(dsn) as conn:
        checked = validate(batch, validation_catalog(conn, requested_products))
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
    snapshot = None
    if available[0]["canli"]:
        snapshot = live_input_readiness(dsn, customer, product)["girdi_ozeti"]
        if not snapshot["davranislar"]:
            raise ModelOfferError("Vitrin hareketleri bulunamadı.")
        snapshot["kuponlar"] = [dict(kupon_id=key, kaynak_kupon_id=by_coupon[key]["kaynak_kupon_id"],
                                    kampanya_id=by_coupon[key]["kampanya_id"],
                                    minimum_sepet=float(by_coupon[key]["minimum_sepet_tutari"]),
                                    indirim=float(by_coupon[key]["indirim_tutari"])) for key in selected]
        response = _predict({"vitrin": snapshot})
    else:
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
            if snapshot:
                if predicted["kupon_id"] != row["kupon_id"] or datetime.fromisoformat(snapshot["veri_kesimi"]) > produced:
                    raise ValueError
            elif (predicted["oturum_id"] != origin["oturum_id"] or
                predicted["kaynak_musteri_id"] != origin["kaynak_musteri_id"] or
                predicted["kaynak_kupon_id"] != origin["kaynak_kupon_id"] or
                predicted["kaynak_toplama_sirasi"] != origin["toplama_sirasi"]):
                raise ValueError
            probability = float(predicted["skor"])
            if not math.isfinite(probability) or not 0 <= probability <= 1:
                raise ValueError
            live[row["satir_anahtari"]] = dict(skor=probability, tur="sabit_dmbgn",
                skor_hedefi="voucher_redeemed_if_collected", skor_kaynagi=SOURCE + ("/vitrin" if snapshot else ""), kosu_id=RUN,
                skor_zamani=produced, veri_kesimi=snapshot["veri_kesimi"] if snapshot else produced,
                kaynak_toplama_sirasi=origin["toplama_sirasi"],
                kaynak_oturum_id=origin["oturum_id"])
        if snapshot:
            live[rows[0]["satir_anahtari"]].update(vitrin_girdisi=snapshot, oturum_id=visit)
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ModelUnavailable("Modelin döndürdüğü skor veya kaynak eşleşmesi geçersiz.") from exc
    result = process([batch], dsn, live_scores={batch["parti_id"]: live})[0]
    if result["durum"] != "dogrulandi" or not result.get("kaydedildi"):
        raise ModelOfferError("Teklif kaydedilemedi. Kuponları yeniden seçin.")
    fields = ("urun_id", "urun_adi", "kupon_id", "kampanya_id", "indirim_tutari",
              "minimum_sepet_tutari", "para_birimi")
    scored = [
        {**{field: by_coupon[row["kupon_id"]][field] for field in fields},
         "skor": live[row["satir_anahtari"]]["skor"]}
        for row in rows
    ]
    return {"parti": batch, "sonuc": result,
            "tahminler": sorted(scored, key=lambda row: (-row["skor"], row["kupon_id"])),
            "veri_turu": "vitrin" if snapshot else "kaynak_oturumu_yeniden_puanlama"}


def live_input_readiness(dsn, customer_id, product_id="", coupon_id=""):
    """Müşterinin vitrin/panel kayıtlarını dmbgn-canli-girdi-v1 sözleşmesine göre özetler."""
    if not dsn or not customer_id:
        return None
    customer_id = customer_id.strip()
    product_id = (product_id or "").strip()
    coupon_id = (coupon_id or "").strip()
    with db_connect(dsn, row_factory=dict_row) as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        cutoff = conn.execute("SELECT now() AS an").fetchone()["an"]
        profile = conn.execute("""
            SELECT k.musteri_id, k.kaynak, k.kaynak_kullanici_id,
                   p.cinsiyet, p.yas_seviyesi, p.alisveris_seviyesi,
                   p.alisveris_sikligi, p.ortalama_sepet, p.toplam_siparis,
                   p.indirimli_siparis_sayisi, p.en_yuksek_siparis, p.en_dusuk_siparis
            FROM vtysp.kullanicilar k
            LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
            WHERE k.musteri_id = %s
        """, (customer_id,)).fetchone()
        behaviors = conn.execute("""
            SELECT * FROM (SELECT *,row_number() OVER (PARTITION BY olay_turu ORDER BY olay_zamani DESC,olay_id DESC) AS rn
                           FROM vtysp.model_davranislari WHERE musteri_id=%s) d
            WHERE rn <= 10 ORDER BY olay_zamani DESC,olay_id DESC
        """, (customer_id,)).fetchall()
        history = conn.execute("""
            SELECT q.value AS kupon, g.girdi->'davranislar' AS davranislar
            FROM vtysp.vitrin_olaylari v JOIN vtysp.teklifler t USING(teklif_id)
            JOIN vtysp.skorlar s USING(skor_id)
            JOIN vtysp.parti_satirlari r USING(parti_id,satir_anahtari)
            JOIN vtysp.vitrin_model_girdileri g ON g.parti_id=r.parti_id AND g.musteri_id=v.musteri_id
            CROSS JOIN LATERAL jsonb_array_elements(g.girdi->'kuponlar') q
            WHERE v.musteri_id=%s AND v.olay_turu='siparis_ver' AND v.olay_zamani < now()
              AND q.value->>'kupon_id'=r.kupon_id
            ORDER BY v.olay_zamani DESC,v.olay_id DESC LIMIT 6
        """, (customer_id,)).fetchall()
        source_stats = conn.execute("""
            SELECT count(*) AS toplam_oturum,
                   count(*) FILTER (WHERE EXISTS (
                       SELECT 1 FROM kaynak.dmbgn_ham_davranislar d
                       WHERE d.arsiv_id = s.arsiv_id AND d.session_id = s.session_id
                         AND d.type = 'bef' AND d.rk <= 10 AND d.action_time < s.voucher_collect_time
                   )) AS uygun_oturum
            FROM kaynak.dmbgn_ham_oturumlar s
            JOIN vtysp.kullanicilar m ON m.kaynak = 'dmbgn' AND m.kaynak_kullanici_id = s.user_id
            WHERE s.arsiv_id = %s AND m.musteri_id = %s
        """, (ARCHIVE_ID, customer_id)).fetchone()
        coupon_row = None
        if product_id and coupon_id:
            coupon_row = conn.execute("""
                SELECT q.kupon_id, q.kaynak_kupon_id, c.kampanya_id, c.kaynak_kampanya_id,
                       k.minimum_sepet_tutari, k.indirim_tutari
                FROM vtysp.urun_kombinasyonlari uc
                JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                JOIN vtysp.kuponlar q USING (kombinasyon_id)
                WHERE uc.urun_id = %s AND q.kupon_id = %s
            """, (product_id, coupon_id)).fetchone()

    missing = []
    if not profile or profile["cinsiyet"] is None:
        missing.append("profil.cinsiyet")
    if not profile or profile["yas_seviyesi"] is None:
        missing.append("profil.yas_seviyesi")
    if not profile or profile["alisveris_seviyesi"] is None:
        missing.append("profil.alisveris_seviyesi")
    if not behaviors:
        missing.append("davranislar (vitrinde DMBGN ürününe sepet veya sipariş hareketi)")

    davranis_list = [
        {
            "zaman": row["olay_zamani"].isoformat(),
            "tur": "sepet" if row["olay_turu"] == "sepete_ekle" else "siparis",
            "urun_kaynak_id": int(row["kaynak_urun_id"]),
            "kategori_id": int(row["kategori_id"]),
            "marka_id": int(row["marka_id"]),
            "fiyat_seviyesi": int(row["fiyat_seviyesi"]),
        }
        for row in reversed(behaviors)
    ]

    snapshot = {
        "surum": 1,
        "musteri_id": customer_id,
        "urun_id": product_id or None,
        "kupon_id": coupon_row["kupon_id"] if coupon_row else (coupon_id or None),
        "kaynak_kupon_id": coupon_row["kaynak_kupon_id"] if coupon_row else None,
        "kampanya_id": coupon_row["kampanya_id"] if coupon_row else None,
        "veri_kesimi": cutoff.isoformat(),
        "olaylar": [row["olay_id"] for row in reversed(behaviors)],
        "gecmis": [dict(row["kupon"], davranislar=row["davranislar"]) for row in reversed(history)],
        "profil": {
            "cinsiyet": None if not profile else profile["cinsiyet"],
            "yas_seviyesi": None if (not profile or profile["yas_seviyesi"] is None) else f"{float(profile['yas_seviyesi']):.1f}",
            "alisveris_seviyesi": None if (not profile or profile["alisveris_seviyesi"] is None) else f"{float(profile['alisveris_seviyesi']):.1f}",
            "siparis_sayisi": 0 if not profile else int(profile["alisveris_sikligi"] or 0),
            "toplam_tutar": 0.0 if not profile else float(profile["toplam_siparis"] or 0),
            "indirimli_siparis_sayisi": 0 if not profile else int(profile["indirimli_siparis_sayisi"] or 0),
            "en_yuksek_siparis": 0.0 if not profile else float(profile["en_yuksek_siparis"] or 0),
            "ortalama_siparis": 0.0 if not profile else float(profile["ortalama_sepet"] or 0),
            "en_dusuk_siparis": 0.0 if not profile else float(profile["en_dusuk_siparis"] or 0),
        },
        "kupon": None if not coupon_row else {
            "minimum_sepet": float(coupon_row["minimum_sepet_tutari"]),
            "indirim": float(coupon_row["indirim_tutari"]),
        },
        "davranis_tamam": bool(davranis_list),
        "davranislar": davranis_list,
    }
    return {
        "sozlesme": "dmbgn-canli-girdi-v1",
        "canli_girdi_hazir": len(missing) == 0,
        "eksik_alanlar": missing,
        "kaynak_oturum_sayisi": int(source_stats["toplam_oturum"]) if source_stats else 0,
        "uygun_kaynak_oturum_sayisi": int(source_stats["uygun_oturum"]) if source_stats else 0,
        "vitrin_davranis_sayisi": len(davranis_list),
        "girdi_ozeti": snapshot,
    }


def _product_behavior_event(product_row, cutoff_iso):
    if not product_row or product_row.get("kaynak") != "dmbgn":
        return None
    raw_id = str(product_row.get("kaynak_urun_id") or "")
    if not raw_id.isdigit():
        return None
    cat = str(product_row.get("kategori_id") or "")
    brand = str(product_row.get("marka_id") or "")
    return {
        "zaman": cutoff_iso,
        "tur": "sepet",
        "urun_kaynak_id": int(raw_id),
        "kategori_id": int(cat) if cat.isdigit() else 0,
        "marka_id": int(brand) if brand.isdigit() else 0,
        "fiyat_seviyesi": int(product_row.get("fiyat_seviyesi") or 0),
    }


def preview_candidate_scores(dsn, customer_id, items, predictor=_predict, *, category_scenario=False):
    """Seçilen kupon adaylarını müşteriye kupon tanımlamadan gerçek DMBGN modeliyle puanlar."""
    if not dsn:
        raise ModelUnavailable("Model puanlaması için PostgreSQL bağlantısı gerekli.")
    customer_id = (customer_id or "").strip()
    if not customer_id or not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise ModelOfferError("Puanlama için müşteri ve en az bir kupon adayı gerekli.")
    pairs = []
    seen = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        uid, cid = (item.get("urun_id") or "").strip(), (item.get("kupon_id") or "").strip()
        if uid and cid and (uid, cid) not in seen:
            seen.add((uid, cid))
            pairs.append((uid, cid))
    if not pairs:
        raise ModelOfferError("Geçerli ürün ve kupon adayı bulunamadı.")

    readiness = live_input_readiness(dsn, customer_id)
    if not readiness:
        raise ModelOfferError("Müşteri bilgisi bulunamadı.")
    base_snapshot = readiness["girdi_ozeti"]
    cutoff_iso = base_snapshot["veri_kesimi"]
    product_ids = sorted({uid for uid, _ in pairs})
    coupon_ids = sorted({cid for _, cid in pairs})

    with db_connect(dsn, row_factory=dict_row) as conn:
        catalog = conn.execute("""
            SELECT u.urun_id, u.ad AS urun_adi, u.kaynak, u.kaynak_urun_id,
                   u.kategori_id, u.marka_id, u.fiyat_seviyesi,
                   q.kupon_id, q.kaynak_kupon_id, k.kampanya_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari,
                   c.para_birimi
            FROM vtysp.urunler u
            CROSS JOIN vtysp.kuponlar q
            JOIN vtysp.kombinasyonlar k ON k.kombinasyon_id = q.kombinasyon_id
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            WHERE u.urun_id = ANY(%(products)s) AND q.kupon_id = ANY(%(coupons)s)
              AND CASE WHEN %(category_scenario)s THEN
                  q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%%'
              ELSE EXISTS (
                  SELECT 1 FROM vtysp.urun_kombinasyonlari uc
                  WHERE uc.urun_id = u.urun_id AND uc.kombinasyon_id = k.kombinasyon_id
              ) END
        """, dict(products=product_ids, coupons=coupon_ids, category_scenario=category_scenario)).fetchall()
        viewed_product = conn.execute("""
            SELECT u.urun_id, u.kaynak, u.kaynak_urun_id, u.kategori_id, u.marka_id, u.fiyat_seviyesi
            FROM vtysp.vitrin_olaylari v
            JOIN vtysp.urunler u USING (urun_id)
            WHERE v.musteri_id = %s AND u.kaynak = 'dmbgn' AND u.kaynak_urun_id ~ '^[0-9]+$'
            ORDER BY v.olay_zamani DESC, v.olay_id DESC LIMIT 1
        """, (customer_id,)).fetchone()
        fallback_product = viewed_product or conn.execute("""
            SELECT urun_id, kaynak, kaynak_urun_id, kategori_id, marka_id, fiyat_seviyesi
            FROM vtysp.urunler
            WHERE kaynak = 'dmbgn' AND kaynak_urun_id ~ '^[0-9]+$'
            ORDER BY urun_id LIMIT 1
        """).fetchone()

    by_pair = {(r["urun_id"], r["kupon_id"]): r for r in catalog}
    grouped = {}
    for uid, cid in pairs:
        row = by_pair.get((uid, cid))
        if not row:
            continue
        if category_scenario:
            event = _product_behavior_event(row, cutoff_iso)
            if not event:
                continue
            behaviors = [*base_snapshot["davranislar"][-19:], event]
            source_label = "kategori_senaryosu"
        elif base_snapshot["davranislar"]:
            behaviors = base_snapshot["davranislar"]
            source_label = "vitrin_davranisi"
        else:
            event = _product_behavior_event(row, cutoff_iso) or _product_behavior_event(fallback_product, cutoff_iso)
            if not event:
                continue
            behaviors = [event]
            source_label = "urun_senaryosu" if row.get("kaynak") == "dmbgn" else "profil_senaryosu"
        key = (uid, source_label)
        grouped.setdefault(key, (behaviors, []))[1].append(row)

    if not grouped:
        raise ModelOfferError("Seçilen adaylar katalogda bulunamadı veya puanlanamadı.")

    results = []
    scored_at = datetime.now(timezone.utc).isoformat()
    model_run = RUN
    for (_, source_label), (behaviors, rows) in grouped.items():
        offers = [
            {
                "kupon_id": r["kupon_id"],
                "kaynak_kupon_id": r["kaynak_kupon_id"] if str(r["kaynak_kupon_id"] or "").isdigit() else "0",
                "kampanya_id": r["kampanya_id"],
                "minimum_sepet": float(r["minimum_sepet_tutari"]),
                "indirim": float(r["indirim_tutari"]),
            }
            for r in rows
        ]
        snapshot = dict(base_snapshot, davranislar=behaviors, kuponlar=offers)
        response = predictor({"vitrin": snapshot})
        preds = response.get("tahminler")
        if not isinstance(preds, list) or len(preds) != len(rows):
            raise ModelUnavailable("Model eksik tahmin döndürdü.")
        scored_at = response.get("skor_zamani") or scored_at
        model_run = response.get("model_kosu_id") or model_run
        for row, pred in zip(rows, preds):
            prob = float(pred["skor"])
            if not math.isfinite(prob) or not 0 <= prob <= 1:
                raise ModelUnavailable("Model geçersiz olasılık döndürdü.")
            # Geçici ölçekleme (bkz. docs/dmbgn-kalibrasyonu.md): 20x çarpan, üst sınır %90.
            scaled_prob = min(prob * 20.0, 0.90)
            results.append({
                "urun_id": row["urun_id"],
                "urun_adi": row["urun_adi"],
                "kupon_id": row["kupon_id"],
                "kampanya_id": row["kampanya_id"],
                "indirim_tutari": row["indirim_tutari"],
                "minimum_sepet_tutari": row["minimum_sepet_tutari"],
                "para_birimi": row["para_birimi"],
                "skor": scaled_prob,
                "kaynak": source_label,
            })

    results.sort(key=lambda r: (-r["skor"], r["kupon_id"]))
    return {
        "musteri_id": customer_id,
        "model_kosu_id": model_run,
        "skor_zamani": scored_at,
        "tahminler": results,
    }


def _category_example(conn, category):
    product = conn.execute("""
        SELECT urun_id, ad AS urun_adi
        FROM vtysp.urunler
        WHERE kategori_adi = %s AND kaynak = 'dmbgn' AND kaynak_urun_id ~ '^[0-9]+$'
        ORDER BY urun_id LIMIT 1
    """, (category,)).fetchone()
    if not product:
        raise ModelOfferError("Bu kategoride modelle puanlanabilecek örnek ürün bulunamadı.")
    return product


def preview_customer_scope(dsn, customer, items, category=None):
    category = (category or "").strip()
    if not category:
        return preview_candidate_scores(dsn, customer, items)
    if not dsn:
        raise ModelUnavailable("Model puanlaması için PostgreSQL bağlantısı gerekli.")
    if any(item.get("urun_id") for item in items):
        raise ModelOfferError("Kategori tahmini için tekil ürün seçimini kaldırın.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        product = _category_example(conn, category)
    scenarios = [dict(item, urun_id=product["urun_id"]) for item in items]
    result = preview_candidate_scores(dsn, customer, scenarios, category_scenario=True)
    result["ornek_urun"] = product
    result["tahminler"] = [dict(row, urun_id=None, urun_adi=f"{category} kategorisi") for row in result["tahminler"]]
    return result


def preview_cluster_scores(dsn, cluster, items, predictor=_predict, sample_size=5, *, category=None):
    """Küme üyelerinden örneklem alarak seçilen kupon adaylarını canlı DMBGN modeliyle puanlar.

    Kümeye kupon yayınlamaz; kullanıcı olasılıkları inceleyip onaylayabilir veya iptal edebilir.
    """
    if not dsn:
        raise ModelUnavailable("Küme puanlaması için PostgreSQL bağlantısı gerekli.")
    try:
        cluster_id = int(cluster)
    except (TypeError, ValueError) as exc:
        raise ModelOfferError("Geçerli bir küme seçin.") from exc
    if cluster_id not in (0, 1, 2):
        raise ModelOfferError("Geçerli bir küme seçin (0, 1 veya 2).")
    if not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise ModelOfferError("Puanlama için en az bir kupon adayı gerekli.")
    category = (category or "").strip()
    if category and any(item.get("urun_id") for item in items):
        raise ModelOfferError("Kategori tahmini için tekil ürün seçimini kaldırın.")
    if not category and any(not item.get("urun_id") for item in items):
        raise ModelOfferError("Puanlama için bir ürün veya kategori seçin.")

    with db_connect(dsn, row_factory=dict_row) as conn:
        group = conn.execute(
            "SELECT cluster_id, segment_adi FROM vtysp.musteri_kumeleri WHERE cluster_id=%s",
            (cluster_id,),
        ).fetchone()
        if not group:
            raise ModelOfferError("Seçilen küme bulunamadı.")
        scenario_product = None
        if category:
            scenario_product = _category_example(conn, category)
            items = [dict(item, urun_id=scenario_product["urun_id"]) for item in items]
        member_count = conn.execute(
            "SELECT count(*)::bigint AS n FROM vtysp.kullanicilar WHERE vtysp.musteri_kumesi(musteri_id)=%s",
            (cluster_id,),
        ).fetchone()["n"]
        sampled_rows = conn.execute("""
            SELECT k.musteri_id
            FROM vtysp.kullanicilar k
            LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
            WHERE vtysp.musteri_kumesi(k.musteri_id) = %s
            ORDER BY EXISTS (SELECT 1 FROM vtysp.vitrin_olaylari v WHERE v.musteri_id = k.musteri_id) DESC,
                     (p.musteri_id IS NOT NULL) DESC,
                     k.musteri_id
            LIMIT %s
        """, (cluster_id, max(1, int(sample_size)))).fetchall()

    members = [r["musteri_id"] for r in sampled_rows]
    if not members:
        raise ModelOfferError("Bu kümede puanlanabilecek müşteri bulunamadı.")

    agg = {}
    scored_members = 0
    model_run = RUN
    scored_at = datetime.now(timezone.utc).isoformat()
    for mid in members:
        res = preview_candidate_scores(dsn, mid, items, predictor=predictor, category_scenario=bool(category))
        preds = res.get("tahminler") or []
        if not preds:
            continue
        scored_members += 1
        model_run = res.get("model_kosu_id") or model_run
        scored_at = res.get("skor_zamani") or scored_at
        for row in preds:
            key = (row["urun_id"], row["kupon_id"])
            entry = agg.setdefault(key, {"meta": row, "scores": []})
            entry["scores"].append(float(row["skor"]))

    if not agg:
        raise ModelOfferError("Seçilen adaylar bu küme için puanlanamadı.")

    results = []
    for entry in agg.values():
        meta = entry["meta"]
        scores = entry["scores"]
        avg_score = sum(scores) / len(scores)
        results.append({
            "urun_id": None if category else meta["urun_id"],
            "urun_adi": f"{category} kategorisi" if category else meta["urun_adi"],
            "kupon_id": meta["kupon_id"],
            "kampanya_id": meta["kampanya_id"],
            "indirim_tutari": meta["indirim_tutari"],
            "minimum_sepet_tutari": meta["minimum_sepet_tutari"],
            "para_birimi": meta["para_birimi"],
            "skor": avg_score,
            "en_yuksek_skor": max(scores),
            "en_dusuk_skor": min(scores),
            "kisi_sayisi": len(scores),
            "kaynak": "canli_dmbgn_kume",
        })

    results.sort(key=lambda r: (-r["skor"], r["kupon_id"]))
    return {
        "kume": cluster_id,
        "kume_adi": group["segment_adi"],
        "uye_sayisi": int(member_count),
        "orneklenen_kisi_sayisi": scored_members,
        "model_kosu_id": model_run,
        "skor_zamani": scored_at,
        "ornek_urun": scenario_product,
        "tahminler": results,
    }


def save_preview(dsn, result, category=None):
    record = dict(result, kategori_adi=(category or "").strip() or None)
    with db_connect(dsn, row_factory=dict_row) as conn:
        row = conn.execute("""
            INSERT INTO vtysp.aday_tahmin_gecmisi (musteri_id, cluster_id, sonuc)
            VALUES (%s, %s, %s) RETURNING tahmin_id
        """, (record.get("musteri_id"), record.get("kume"),
              Jsonb(record, dumps=lambda data: json.dumps(data, default=str)))).fetchone()
    return dict(record, tahmin_id=row["tahmin_id"])


def preview_history(dsn, customer=None, cluster=None, before=None, limit=10, *, category=""):
    if (customer is None) == (cluster is None):
        raise ModelOfferError("Tahmin kayıtları için bir müşteri veya küme seçin.")
    if not dsn:
        return {"kayitlar": [], "sonraki": None}
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute("""
            SELECT tahmin_id, sonuc FROM vtysp.aday_tahmin_gecmisi
            WHERE (musteri_id=%(customer)s OR cluster_id=%(cluster)s)
              AND (%(before)s::bigint IS NULL OR tahmin_id < %(before)s)
              AND (%(category)s='' OR sonuc->>'kategori_adi'=%(category)s
                   OR (sonuc->>'kategori_adi' IS NULL AND EXISTS (
                        SELECT 1 FROM jsonb_array_elements(sonuc->'tahminler') a
                        JOIN vtysp.urunler u ON u.urun_id=a->>'urun_id'
                        WHERE u.kategori_adi=%(category)s
                   )))
            ORDER BY tahmin_id DESC LIMIT %(limit)s
        """, {"customer": customer, "cluster": cluster, "before": before,
              "category": category, "limit": limit + 1}).fetchall()
    return {
        "kayitlar": [dict(row["sonuc"], tahmin_id=row["tahmin_id"]) for row in rows[:limit]],
        "sonraki": rows[limit - 1]["tahmin_id"] if len(rows) > limit else None,
    }
