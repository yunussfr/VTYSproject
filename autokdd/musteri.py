"""Müşteri profil/hesap yönetimi, kaydedilen elle adaylar, model tahminleri ve mağaza vitrini teklif akışı."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import math
import random
import re
from uuid import uuid4

from jsonschema import Draft202012Validator, FormatChecker
import psycopg
from autokdd.db import connect as db_connect
from psycopg.rows import dict_row

from .demo import process
from .dmbgn_kaynak import ARCHIVE_ID
from .dmbgn_teklif import (
    ModelOfferError,
    ModelUnavailable,
    eligible_coupons,
    score_batch,
    score_sessions,
)
from .elle import CATALOG, ROOT
from .queries import query
from .teklif import archive_options, ranking_key
from .uzay import CLUSTERS

PROFILE_SCHEMA = json.loads((ROOT / "contracts/musteri-profil-v1.schema.json").read_text(encoding="utf-8"))
PROFILE_VALIDATOR = Draft202012Validator(PROFILE_SCHEMA, format_checker=FormatChecker())
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+$")
TIER_TO_CLUSTER = {"Premium": 0, "VIP": 0, "Yeni": 1, "Standart": 2}
ISTANBUL = timezone(timedelta(hours=3))


class ProfileValidationError(ValueError):
    pass


def _clean_text(value):
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def _default_name(customer_id):
    if customer_id == "b02-musteri":
        return "Örnek Müşteri 1"
    if customer_id == "demo-musteri-001":
        return "Örnek Müşteri 2"
    if customer_id.startswith("dmbgn-"):
        return "Müşteri " + customer_id[6:]
    return "Müşteri " + customer_id


def _serial(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def _optional_int(value, label):
    if value is None or str(value).strip() == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError) as exc:
        raise ProfileValidationError(f"{label} tam sayı olmalıdır.") from exc


def validate_profile_payload(raw):
    if not isinstance(raw, dict):
        raise ProfileValidationError("Profil verisi JSON nesnesi olmalıdır.")
    payload = {
        "sozlesme_surumu": raw.get("sozlesme_surumu", 1),
        "musteri_id": str(raw.get("musteri_id", "")).strip(),
        "ad_soyad": str(raw.get("ad_soyad", "")).strip(),
        "eposta": _clean_text(raw.get("eposta")),
        "telefon": _clean_text(raw.get("telefon")),
        "sehir": _clean_text(raw.get("sehir")),
        "uyelik_seviyesi": str(raw.get("uyelik_seviyesi") or "Standart").strip(),
        "tercih_kategori": _clean_text(raw.get("tercih_kategori")),
        "cinsiyet": _clean_text(raw.get("cinsiyet")),
        "yas_seviyesi": _optional_int(raw.get("yas_seviyesi"), "Yaş seviyesi"),
        "alisveris_seviyesi": _optional_int(raw.get("alisveris_seviyesi"), "Alışveriş seviyesi"),
        "notlar": _clean_text(raw.get("notlar")),
    }
    try:
        payload["ortalama_sepet"] = round(float(raw.get("ortalama_sepet", 0) or 0), 2)
    except (TypeError, ValueError) as exc:
        raise ProfileValidationError("Ortalama sepet geçerli bir sayı olmalıdır.") from exc
    try:
        payload["alisveris_sikligi"] = int(raw.get("alisveris_sikligi", 0) or 0)
    except (TypeError, ValueError) as exc:
        raise ProfileValidationError("Alışveriş sıklığı tam sayı olmalıdır.") from exc
    for num_field, label in (
        ("toplam_siparis", "Toplam sipariş"),
        ("en_yuksek_siparis", "En yüksek sipariş"),
        ("en_dusuk_siparis", "En düşük sipariş"),
    ):
        try:
            payload[num_field] = round(float(raw.get(num_field, 0) or 0), 2)
        except (TypeError, ValueError) as exc:
            raise ProfileValidationError(f"{label} geçerli bir sayı olmalıdır.") from exc
    try:
        payload["indirimli_siparis_sayisi"] = int(raw.get("indirimli_siparis_sayisi", 0) or 0)
    except (TypeError, ValueError) as exc:
        raise ProfileValidationError("İndirimli sipariş sayısı tam sayı olmalıdır.") from exc

    errors = sorted(PROFILE_VALIDATOR.iter_errors(payload), key=lambda e: list(e.path))
    if errors:
        first = errors[0]
        field = ".".join(str(p) for p in first.path) or "profil"
        raise ProfileValidationError(f"Profil sözleşmesi doğrulaması başarısız ({field}): {first.message}")

    if payload["eposta"] and not EMAIL_RE.match(payload["eposta"]):
        raise ProfileValidationError("Geçerli bir e-posta adresi girin veya alanı boş bırakın.")
    return payload


def _ensure_space_coordinates(conn, customer_id, tier, basket, frequency):
    exists = query(
        conn,
        "uzay_musteri_var_mi",
        "SELECT 1 FROM vtysp.musteri_uzay_koordinatlari WHERE musteri_id=%s",
        (customer_id,),
    ).fetchone()
    if exists:
        cluster_id = TIER_TO_CLUSTER.get(tier, 2)
        query(
            conn,
            "uzay_segment_guncelle",
            """
            UPDATE vtysp.musteri_uzay_koordinatlari
            SET cluster_id=%s, guncelleme_zamani=now()
            WHERE musteri_id=%s
            """,
            (cluster_id, customer_id),
        )
        return

    cluster_id = TIER_TO_CLUSTER.get(tier, 2)
    cluster = CLUSTERS[cluster_id]
    rng = random.Random(f"uzay-hesap-{customer_id}")
    cx, cy, cz = cluster["center"]
    x = round(max(-1.35, min(1.35, cx + rng.gauss(0.0, 0.28))), 4)
    y = round(max(-1.35, min(1.35, cy + min(0.35, frequency * 0.015) + rng.gauss(0.0, 0.22))), 4)
    z = round(max(-1.35, min(1.35, cz + min(0.30, basket / 4000.0) + rng.gauss(0.0, 0.22))), 4)
    uniqueness = round(max(0.35, min(0.97, 0.55 + min(0.35, (basket / 3000.0) + (frequency * 0.01)))), 4)

    query(
        conn,
        "uzay_yeni_musteri_ekle",
        """
        INSERT INTO vtysp.musteri_uzay_koordinatlari
            (musteri_id, x, y, z, uniqueness_score, cluster_id)
        VALUES (%s, %s, %s, %s, %s, %s)
        ON CONFLICT (musteri_id) DO NOTHING
        """,
        (customer_id, x, y, z, uniqueness, cluster["id"]),
    )

    neighbors = query(
        conn,
        "uzay_yeni_komsular",
        """
        SELECT musteri_id, x, y, z
        FROM vtysp.musteri_uzay_koordinatlari
        WHERE cluster_id=%s AND musteri_id <> %s
        ORDER BY power(x - %s, 2) + power(y - %s, 2) + power(z - %s, 2)
        LIMIT 4
        """,
        (cluster_id, customer_id, x, y, z),
    ).fetchall()
    for idx, nb in enumerate(neighbors):
        dist = math.sqrt((nb["x"] - x) ** 2 + (nb["y"] - y) ** 2 + (nb["z"] - z) ** 2)
        weight = round(max(0.62, min(0.95, 0.92 - dist * 0.24 - idx * 0.02)), 4)
        src, dst = (customer_id, nb["musteri_id"]) if customer_id < nb["musteri_id"] else (nb["musteri_id"], customer_id)
        query(
            conn,
            "uzay_yeni_bag_ekle",
            """
            INSERT INTO vtysp.musteri_korelasyon_baglari (kaynak_musteri_id, hedef_musteri_id, weight)
            VALUES (%s, %s, %s)
            ON CONFLICT (kaynak_musteri_id, hedef_musteri_id) DO NOTHING
            """,
            (src, dst, weight),
        )


def customer_profile(dsn, customer_id):
    customer_id = (customer_id or "").strip()
    if not customer_id:
        raise ProfileValidationError("Müşteri kimliği gereklidir.")
    if not dsn:
        return {
            "musteri_id": customer_id,
            "kayitli": False,
            "profil_kayitli": False,
            "ad_soyad": _default_name(customer_id),
            "eposta": None,
            "telefon": None,
            "sehir": None,
            "uyelik_seviyesi": "Standart",
            "tercih_kategori": None,
            "cinsiyet": None,
            "yas_seviyesi": None,
            "alisveris_seviyesi": None,
            "ortalama_sepet": 0.0,
            "alisveris_sikligi": 0,
            "toplam_siparis": 0.0,
            "indirimli_siparis_sayisi": 0,
            "en_yuksek_siparis": 0.0,
            "en_dusuk_siparis": 0.0,
            "profil_kaynagi": None,
            "notlar": None,
            "kaynak": None,
            "kaynak_kullanici_id": None,
            "uzay": None,
            "istatistik": {
                "model_tahmin_sayisi": 0,
                "kaynak_oturum_sayisi": 0,
                "uygun_kaynak_oturum_sayisi": 0,
                "vitrin_davranis_sayisi": 0,
                "elle_aday_sayisi": 0,
                "elle_parti_sayisi": 0,
                "kabul_edilen_teklif": 0,
                "toplam_puan": 0,
            },
        }

    with db_connect(dsn, row_factory=dict_row) as conn:
        row = query(
            conn,
            "musteri_profil_oku",
            """
            SELECT
                k.musteri_id,
                k.kaynak,
                k.kaynak_kullanici_id,
                p.ad_soyad,
                p.eposta,
                p.telefon,
                p.sehir,
                p.uyelik_seviyesi,
                p.tercih_kategori,
                p.cinsiyet,
                p.yas_seviyesi,
                p.alisveris_seviyesi,
                p.ortalama_sepet,
                p.alisveris_sikligi,
                p.toplam_siparis,
                p.indirimli_siparis_sayisi,
                p.en_yuksek_siparis,
                p.en_dusuk_siparis,
                p.profil_kaynagi,
                p.son_oturum_id::text AS son_oturum_id,
                p.notlar,
                p.olusturma_zamani,
                p.guncelleme_zamani,
                u.x,
                u.y,
                u.z,
                u.uniqueness_score,
                u.cluster_id,
                mk.segment_adi,
                mk.segment_etiketi
            FROM vtysp.kullanicilar k
            LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
            LEFT JOIN vtysp.musteri_uzay_koordinatlari u USING (musteri_id)
            LEFT JOIN vtysp.musteri_kumeleri mk ON mk.cluster_id = u.cluster_id
            WHERE k.musteri_id = %s
            """,
            (customer_id,),
        ).fetchone()

        stats = query(
            conn,
            "musteri_profil_istatistik",
            """
            SELECT
                (SELECT count(*) FROM vtysp.parti_satirlari r
                 JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s AND s.tur IN ('hazir_dmbgn', 'sabit_dmbgn')) AS model_tahmin_sayisi,
                (SELECT count(*) FROM kaynak.dmbgn_ham_oturumlar s
                 JOIN vtysp.kullanicilar m ON m.kaynak='dmbgn' AND m.kaynak_kullanici_id=s.user_id
                 WHERE s.arsiv_id=%(archive)s AND m.musteri_id=%(cid)s) AS kaynak_oturum_sayisi,
                (SELECT count(*) FROM kaynak.dmbgn_ham_oturumlar s
                 JOIN vtysp.kullanicilar m ON m.kaynak='dmbgn' AND m.kaynak_kullanici_id=s.user_id
                 WHERE s.arsiv_id=%(archive)s AND m.musteri_id=%(cid)s
                   AND EXISTS (SELECT 1 FROM kaynak.dmbgn_ham_davranislar d
                               WHERE d.arsiv_id=s.arsiv_id AND d.session_id=s.session_id
                                 AND d.type='bef' AND d.rk <= 10 AND d.action_time < s.voucher_collect_time)) AS uygun_kaynak_oturum_sayisi,
                (SELECT count(*) FROM vtysp.vitrin_olaylari v
                 WHERE v.musteri_id=%(cid)s AND v.olay_turu IN ('sepete_ekle', 'siparis_ver')) AS vitrin_davranis_sayisi,
                (SELECT count(*) FROM vtysp.parti_satirlari r
                 JOIN vtysp.veri_partileri vp USING (parti_id)
                 WHERE r.musteri_id=%(cid)s AND vp.kaynak='elle') AS elle_aday_sayisi,
                (SELECT count(DISTINCT r.parti_id) FROM vtysp.parti_satirlari r
                 JOIN vtysp.veri_partileri vp USING (parti_id)
                 WHERE r.musteri_id=%(cid)s AND vp.kaynak='elle') AS elle_parti_sayisi,
                (SELECT count(*) FROM vtysp.atamalar a
                 JOIN vtysp.teklifler t USING (teklif_id)
                 JOIN vtysp.skorlar s USING (skor_id)
                 JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s) AS kabul_edilen_teklif,
                (SELECT coalesce(sum(o.puan), 0) FROM vtysp.oduller o
                 JOIN vtysp.atamalar a USING (teklif_id)
                 JOIN vtysp.teklifler t USING (teklif_id)
                 JOIN vtysp.skorlar s USING (skor_id)
                 JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s) AS toplam_puan,
                (SELECT count(*) FROM vtysp.musteri_korelasyon_baglari
                 WHERE kaynak_musteri_id=%(cid)s OR hedef_musteri_id=%(cid)s) AS uzay_bag_sayisi
            """,
            {"cid": customer_id, "archive": ARCHIVE_ID},
        ).fetchone()

    if not row:
        return {
            "musteri_id": customer_id,
            "kayitli": False,
            "profil_kayitli": False,
            "ad_soyad": _default_name(customer_id),
            "eposta": None,
            "telefon": None,
            "sehir": None,
            "uyelik_seviyesi": "Standart",
            "tercih_kategori": None,
            "cinsiyet": None,
            "yas_seviyesi": None,
            "alisveris_seviyesi": None,
            "ortalama_sepet": 0.0,
            "alisveris_sikligi": 0,
            "toplam_siparis": 0.0,
            "indirimli_siparis_sayisi": 0,
            "en_yuksek_siparis": 0.0,
            "en_dusuk_siparis": 0.0,
            "profil_kaynagi": None,
            "notlar": None,
            "kaynak": None,
            "kaynak_kullanici_id": None,
            "uzay": None,
            "istatistik": {
                "model_tahmin_sayisi": 0,
                "kaynak_oturum_sayisi": 0,
                "uygun_kaynak_oturum_sayisi": 0,
                "vitrin_davranis_sayisi": 0,
                "elle_aday_sayisi": 0,
                "elle_parti_sayisi": 0,
                "kabul_edilen_teklif": 0,
                "toplam_puan": 0,
            },
        }

    uzay = None
    if row["segment_adi"] is not None:
        uzay = {
            "x": float(row["x"]),
            "y": float(row["y"]),
            "z": float(row["z"]),
            "uniqueness_score": float(row["uniqueness_score"]),
            "cluster_id": int(row["cluster_id"]),
            "segment_adi": row["segment_adi"],
            "segment_etiketi": row["segment_etiketi"],
            "bag_sayisi": int(stats["uzay_bag_sayisi"]),
        }

    inferred_tier = row["uyelik_seviyesi"] or (row["segment_adi"] if row["segment_adi"] in ("Premium", "Yeni", "Standart") else "Standart")
    return {
        "musteri_id": row["musteri_id"],
        "kayitli": True,
        "profil_kayitli": row["ad_soyad"] is not None,
        "ad_soyad": row["ad_soyad"] or _default_name(row["musteri_id"]),
        "eposta": row["eposta"],
        "telefon": row["telefon"],
        "sehir": row["sehir"],
        "uyelik_seviyesi": inferred_tier,
        "tercih_kategori": row["tercih_kategori"],
        "cinsiyet": row["cinsiyet"],
        "yas_seviyesi": None if row["yas_seviyesi"] is None else int(row["yas_seviyesi"]),
        "alisveris_seviyesi": None if row["alisveris_seviyesi"] is None else int(row["alisveris_seviyesi"]),
        "ortalama_sepet": _serial(row["ortalama_sepet"]) if row["ortalama_sepet"] is not None else 0.0,
        "alisveris_sikligi": int(row["alisveris_sikligi"]) if row["alisveris_sikligi"] is not None else 0,
        "toplam_siparis": _serial(row["toplam_siparis"]) if row["toplam_siparis"] is not None else 0.0,
        "indirimli_siparis_sayisi": int(row["indirimli_siparis_sayisi"]) if row["indirimli_siparis_sayisi"] is not None else 0,
        "en_yuksek_siparis": _serial(row["en_yuksek_siparis"]) if row["en_yuksek_siparis"] is not None else 0.0,
        "en_dusuk_siparis": _serial(row["en_dusuk_siparis"]) if row["en_dusuk_siparis"] is not None else 0.0,
        "profil_kaynagi": row["profil_kaynagi"],
        "son_oturum_id": row["son_oturum_id"],
        "notlar": row["notlar"],
        "olusturma_zamani": _serial(row["olusturma_zamani"]),
        "guncelleme_zamani": _serial(row["guncelleme_zamani"]),
        "kaynak": row["kaynak"],
        "kaynak_kullanici_id": row["kaynak_kullanici_id"],
        "uzay": uzay,
        "istatistik": {
            "model_tahmin_sayisi": int(stats["model_tahmin_sayisi"]),
            "kaynak_oturum_sayisi": int(stats["kaynak_oturum_sayisi"]),
            "uygun_kaynak_oturum_sayisi": int(stats["uygun_kaynak_oturum_sayisi"]),
            "vitrin_davranis_sayisi": int(stats["vitrin_davranis_sayisi"]),
            "elle_aday_sayisi": int(stats["elle_aday_sayisi"]),
            "elle_parti_sayisi": int(stats["elle_parti_sayisi"]),
            "kabul_edilen_teklif": int(stats["kabul_edilen_teklif"]),
            "toplam_puan": int(stats["toplam_puan"]),
        },
    }


# Müşteri vitrinden iletişim ve model demografi bilgilerini, mağaza panelden bunlara ek olarak
# üyelik seviyesi ve notları yazar. Sipariş istatistikleri elle girilmez; kaynak ve vitrin siparişlerinden türetilir.
CUSTOMER_FIELDS = (
    "ad_soyad", "eposta", "telefon", "sehir", "tercih_kategori",
    "cinsiyet", "yas_seviyesi", "alisveris_seviyesi",
)
STORE_FIELDS = CUSTOMER_FIELDS + ("uyelik_seviyesi", "notlar")
PROFILE_SCOPES = {"musteri": CUSTOMER_FIELDS, "magaza": STORE_FIELDS}


def save_customer_profile(dsn, raw_payload, kapsam="magaza", oturum_id=None, yonetici=None):
    payload = validate_profile_payload(raw_payload)
    if not dsn:
        raise ProfileValidationError("PostgreSQL bağlantısı olmadan müşteri hesabı kaydedilemez.")
    fields = PROFILE_SCOPES[kapsam]
    columns = ", ".join(fields)
    values = ", ".join(f"%({name})s" for name in fields)
    updates = ", ".join(f"{name} = EXCLUDED.{name}" for name in fields)
    source_tag = "vitrin" if kapsam == "musteri" else "panel"
    reason = "profil_guncelleme" if kapsam == "musteri" else "panel_guncelleme"

    with db_connect(dsn, row_factory=dict_row) as conn, conn.transaction():
        inserted = query(
            conn,
            "musteri_hesap_ekle",
            "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT (musteri_id) DO NOTHING",
            (payload["musteri_id"],),
        )
        is_new = inserted.rowcount == 1
        if raw_payload.get("yeni_hesap") is True and not is_new:
            raise ProfileValidationError("Bu müşteri kodu zaten kullanılıyor; başka bir kod seçin.")
        active_visit = None
        visit_admin = yonetici
        if oturum_id:
            vrow = conn.execute("""
                SELECT oturum_id::text AS oturum_id, yonetici FROM vtysp.vitrin_oturumlari
                WHERE oturum_id=%s AND musteri_id=%s
            """, (oturum_id, payload["musteri_id"])).fetchone()
            if vrow:
                active_visit = vrow["oturum_id"]
                if not visit_admin:
                    visit_admin = vrow["yonetici"]
        stored = query(
            conn,
            f"musteri_profil_kaydet_{kapsam}",
            f"""
            INSERT INTO vtysp.musteri_profilleri (musteri_id, {columns}, profil_kaynagi, son_oturum_id, guncelleme_zamani)
            VALUES (%(musteri_id)s, {values}, %(profil_kaynagi)s, %(son_oturum_id)s, now())
            ON CONFLICT (musteri_id) DO UPDATE SET
                {updates},
                son_oturum_id = COALESCE(EXCLUDED.son_oturum_id, vtysp.musteri_profilleri.son_oturum_id),
                guncelleme_zamani = now()
            RETURNING ad_soyad, uyelik_seviyesi, tercih_kategori, cinsiyet, yas_seviyesi, alisveris_seviyesi,
                      alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
                      en_yuksek_siparis, en_dusuk_siparis
            """,
            {**payload, "profil_kaynagi": source_tag, "son_oturum_id": active_visit},
        ).fetchone()
        conn.execute("""
            INSERT INTO vtysp.oturum_profil_degisiklikleri (
                musteri_id, oturum_id, yonetici, kaynak, degisiklik_nedeni,
                ad_soyad, uyelik_seviyesi, tercih_kategori, cinsiyet, yas_seviyesi, alisveris_seviyesi,
                alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
                en_yuksek_siparis, en_dusuk_siparis
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """, (
            payload["musteri_id"], active_visit, visit_admin, source_tag, reason,
            stored["ad_soyad"], stored["uyelik_seviyesi"], stored["tercih_kategori"],
            stored["cinsiyet"], stored["yas_seviyesi"], stored["alisveris_seviyesi"],
            stored["alisveris_sikligi"], stored["ortalama_sepet"], stored["toplam_siparis"],
            stored["indirimli_siparis_sayisi"], stored["en_yuksek_siparis"], stored["en_dusuk_siparis"],
        ))
        _ensure_space_coordinates(
            conn,
            payload["musteri_id"],
            stored["uyelik_seviyesi"],
            float(stored["ortalama_sepet"]),
            int(stored["alisveris_sikligi"]),
        )

    profile = customer_profile(dsn, payload["musteri_id"])
    profile["yeni_olusturuldu"] = is_new
    return profile


def customer_manual_batches(dsn, customer_id, limit=25, *, include_predictions=True):
    if not dsn or not customer_id:
        return []
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = query(
            conn,
            "musteri_elle_partileri",
            """
            SELECT
                p.parti_id,
                p.olusturma_zamani,
                p.teklif_kesimi,
                r.kosu_id,
                r.satir_anahtari,
                r.musteri_id,
                r.urun_id,
                u.ad AS urun_adi,
                k.kampanya_id,
                r.kombinasyon_id,
                r.kupon_id,
                k.indirim_tutari,
                k.minimum_sepet_tutari,
                c.para_birimi,
                r.gecerlilik_baslangici,
                r.gecerlilik_bitisi,
                s.skor,
                s.tur,
                s.skor_kaynagi,
                s.model_kosu_id,
                (SELECT t.karar FROM vtysp.teklifler t WHERE t.skor_id = s.skor_id ORDER BY t.sira DESC LIMIT 1) AS son_karar
            FROM vtysp.veri_partileri p
            JOIN vtysp.parti_satirlari r USING (parti_id)
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            LEFT JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
            WHERE p.kaynak = 'elle' AND r.musteri_id = %s
              AND (%s OR p.girdi->>'sadece_tahmin' IS DISTINCT FROM 'true')
            ORDER BY p.olusturma_zamani DESC, p.parti_id DESC, r.satir_anahtari
            LIMIT %s
            """,
            (customer_id, include_predictions, limit * 8),
        ).fetchall()

    grouped = {}
    for row in rows:
        pid = row["parti_id"]
        if pid not in grouped:
            if len(grouped) >= limit:
                continue
            grouped[pid] = {
                "parti_id": pid,
                "kosu_id": row["kosu_id"],
                "olusturma_zamani": _serial(row["olusturma_zamani"]),
                "teklif_kesimi": _serial(row["teklif_kesimi"]),
                "urun_id": row["urun_id"],
                "urun_adi": row["urun_adi"],
                "skorlu_sayisi": 0,
                "satirlar": [],
            }
        item = {
            "satir_anahtari": row["satir_anahtari"],
            "musteri_id": row["musteri_id"],
            "urun_id": row["urun_id"],
            "kampanya_id": row["kampanya_id"],
            "kombinasyon_id": row["kombinasyon_id"],
            "kupon_id": row["kupon_id"],
            "indirim_tutari": str(row["indirim_tutari"]),
            "minimum_sepet_tutari": str(row["minimum_sepet_tutari"]),
            "para_birimi": row["para_birimi"],
            "gecerlilik_baslangici": _serial(row["gecerlilik_baslangici"]),
            "gecerlilik_bitisi": _serial(row["gecerlilik_bitisi"]),
            "skor": _serial(row["skor"]),
            "tur": row["tur"],
            "skor_kaynagi": row["skor_kaynagi"],
            "model_kosu_id": row["model_kosu_id"],
            "son_karar": row["son_karar"],
        }
        if item["skor"] is not None:
            grouped[pid]["skorlu_sayisi"] += 1
        grouped[pid]["satirlar"].append(item)
    return list(grouped.values())


def customer_predictions(dsn, customer_id):
    if not dsn or not customer_id:
        return {"dmbgn": None, "tahmin_kosulari": [], "elle_partiler": [], "kume": None}

    with db_connect(dsn, row_factory=dict_row) as conn:
        cluster = query(conn, "musteri_tahmin_kumesi", """
            SELECT k.cluster_id, k.segment_adi
            FROM vtysp.kullanicilar m
            JOIN vtysp.musteri_kumeleri k ON k.cluster_id = vtysp.musteri_kumesi(m.musteri_id)
            WHERE m.musteri_id = %s
        """, (customer_id,)).fetchone()
        rows = query(conn, "musteri_model_tahminleri", """
            WITH dolu AS MATERIALIZED (SELECT kupon_id FROM vtysp.dolu_kuponlar(%(customer)s))
            SELECT DISTINCT ON (r.parti_id, r.urun_id, r.kupon_id)
                   r.parti_id, r.kosu_id, r.musteri_id, r.urun_id, u.ad AS urun_adi,
                   r.kupon_id, r.kombinasyon_id, k.kampanya_id, k.indirim_tutari,
                   k.minimum_sepet_tutari, c.para_birimi, r.kaynak_oturum_id,
                   r.gecerlilik_baslangici, r.gecerlilik_bitisi, p.kaynak,
                   (p.girdi->>'sadece_tahmin' IS NOT DISTINCT FROM 'true') AS sadece_tahmin,
                   s.skor, s.tur, s.skor_kaynagi, s.model_kosu_id,
                   s.skor_zamani, s.kaynak_toplama_sirasi,
                   (q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                    AND d.kupon_id IS NULL) AS tanimlanabilir
            FROM vtysp.parti_satirlari r
            JOIN vtysp.veri_partileri p USING (parti_id)
            JOIN vtysp.autokdd_kosulari a USING (parti_id, kosu_id)
            JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kuponlar q USING (kupon_id, kombinasyon_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            LEFT JOIN dolu d ON d.kupon_id=r.kupon_id
            WHERE r.musteri_id=%(customer)s AND a.durum='basarili'
              AND s.tur IN ('hazir_dmbgn', 'sabit_dmbgn')
            ORDER BY r.parti_id, r.urun_id, r.kupon_id, s.skor_zamani DESC,
                     s.kaynak_toplama_sirasi DESC NULLS LAST, r.satir_anahtari
        """, {"customer": customer_id}).fetchall()

    by_batch = {}
    for row in rows:
        by_batch.setdefault((row["parti_id"], row["urun_id"]), []).append(row)
    runs = []
    for candidates in by_batch.values():
        top = min(candidates, key=ranking_key)
        scored_at = max(row["skor_zamani"] for row in candidates)
        ranked = [dict({key: _serial(value) for key, value in row.items()},
                       indirim_tutari=str(row["indirim_tutari"]),
                       minimum_sepet_tutari=str(row["minimum_sepet_tutari"]))
                  for row in sorted(candidates, key=ranking_key)]
        runs.append(dict(
            parti=dict(parti_id=top["parti_id"], kaynak=top["kaynak"], satirlar=ranked),
            sadece_tahmin=top["sadece_tahmin"],
            kosu_id=top["kosu_id"], adaylar=ranked,
            ozet=dict(toplam_tahmin=len(ranked), en_yuksek_skor=float(top["skor"]),
                      onerilen_kupon=top["kupon_id"], onerilen_kampanya=top["kampanya_id"],
                      skor_kaynagi=top["skor_kaynagi"], model_kosu_id=top["model_kosu_id"],
                      urun_id=top["urun_id"], urun_adi=top["urun_adi"], skor_zamani=scored_at.isoformat()),
        ))
    runs.sort(key=lambda run: (datetime.fromisoformat(run["ozet"]["skor_zamani"]), run["parti"]["parti_id"]),
              reverse=True)
    return {
        "dmbgn": runs[0] if runs else None,
        "tahmin_kosulari": runs,
        "elle_partiler": customer_manual_batches(dsn, customer_id, limit=12),
        "kume": cluster,
    }


def storefront_offer_source(dsn, customer_id, product_id=""):
    """Mağaza vitrininde aktif müşteri için kayıtlı veya sabit DMBGN modeline uygun teklif kaynağını döndürür."""
    if not dsn or not customer_id:
        return None
    product_id = (product_id or "").strip()

    # Vitrin hareketi varsa eski partinin skorunu yeni hareketler için kullanma.
    eligible = eligible_coupons(dsn, customer_id, product_id, limit=20) if product_id else []
    if eligible and eligible[0]["canli"]:
        return dict(kaynak_turu="vitrin", parti=None, urun_id=product_id, uygun_kupon_sayisi=len(eligible))
    # 1) Önce müşterinin bu ürün için kaydedilmiş gerçek/panel skorlu partilerine bak
    batches = customer_manual_batches(dsn, customer_id, limit=15, include_predictions=False)
    # Puan ve küme teklifleri kendi karar listesindedir, model kartında ikinci kez sunulmaz.
    batches = [b for b in batches if not b["parti_id"].startswith(("puan-", "kume-"))]
    for batch in batches:
        if product_id and batch["urun_id"] != product_id:
            continue
        if batch["skorlu_sayisi"] > 0 and any(r.get("tur") in ("sabit_dmbgn", "hazir_dmbgn") for r in batch["satirlar"]):
            return {
                "kaynak_turu": "sabit_dmbgn",
                "kaynak_etiketi": "DMBGN sabit model teklifi",
                "parti": {
                    "parti_id": batch["parti_id"],
                    "kaynak": "elle",
                    "satirlar": batch["satirlar"],
                },
                "kosu_id": batch["kosu_id"],
                "urun_id": batch["urun_id"],
                "urun_adi": batch["urun_adi"],
                "kaydedildi": True,
                "secilen_adaylar": True,
                "uygun_kupon_sayisi": batch["skorlu_sayisi"],
            }

    # 2) Müşterinin bu ürün için kaynak oturumu ve teklif öncesi davranışı varsa sabit modelle yeniden puanlanabilir
    if product_id:
        if eligible:
            return {
                "kaynak_turu": "sabit_dmbgn_hazir",
                "kaynak_etiketi": "DMBGN sabit model yeniden puanlamasına hazır",
                "parti": None,
                "urun_id": product_id,
                "urun_adi": eligible[0]["urun_adi"],
                "kaydedildi": False,
                "secilen_adaylar": True,
                "uygun_kupon_sayisi": len(eligible),
            }

    # 3) Demo ürününde arşivlenmiş DMBGN tahminleri varsa onları sun
    if not product_id or product_id == "demo-urun-001":
        dmbgn = archive_options(dsn, customer_id)
        if dmbgn and dmbgn.get("adaylar"):
            return {
                "kaynak_turu": "dmbgn",
                "kaynak_etiketi": "DMBGN arşiv tahmini",
                "parti": dmbgn["parti"],
                "kosu_id": dmbgn["kosu_id"],
                "urun_id": "demo-urun-001",
                "urun_adi": dmbgn["adaylar"][0].get("urun_adi") or "Demo ürünü",
                "kaydedildi": True,
                "secilen_adaylar": False,
                "uygun_kupon_sayisi": len(dmbgn["adaylar"]),
            }

    # 4) Panelden manuel olarak kaydedilmiş skorlu bir parti varsa onu da koru (rastgele üretmeden)
    for batch in batches:
        if product_id and batch["urun_id"] != product_id:
            continue
        if batch["skorlu_sayisi"] > 0:
            return {
                "kaynak_turu": "elle",
                "kaynak_etiketi": "Panelden kaydedilen kişisel kupon adayları",
                "parti": {
                    "parti_id": batch["parti_id"],
                    "kaynak": "elle",
                    "satirlar": batch["satirlar"],
                },
                "kosu_id": batch["kosu_id"],
                "urun_id": batch["urun_id"],
                "urun_adi": batch["urun_adi"],
                "kaydedildi": True,
                "secilen_adaylar": True,
                "uygun_kupon_sayisi": batch["skorlu_sayisi"],
            }

    return {
        "kaynak_turu": None,
        "kaynak_etiketi": "Uygun model oturumu bulunamadı",
        "parti": None,
        "urun_id": product_id or None,
        "uygun_kupon_sayisi": 0,
        "mesaj": "Bu ürün ve hesap için gerekli DMBGN oturum ve davranış verisi bulunmuyor.",
    }


STOREFRONT_COUPONS = 3


def generate_storefront_offer(dsn, customer_id, product_id="b02-urun", scorer=None, visit=None):
    """Vitrin hareketleri varsa yeni grafı, yoksa uygun kaynak oturumlarını puanlar."""
    customer_id = (customer_id or "").strip()
    product_id = (product_id or "b02-urun").strip()
    if not customer_id or not re.fullmatch(r"[a-zA-Z0-9_-]{2,64}", customer_id):
        raise ProfileValidationError("Geçerli bir müşteri kimliği gereklidir.")
    if not dsn:
        raise ProfileValidationError("Vitrin teklifi için PostgreSQL bağlantısı gereklidir.")

    eligible = eligible_coupons(dsn, customer_id, product_id, limit=STOREFRONT_COUPONS)
    if not eligible:
        raise ProfileValidationError(
            "Bu müşteri ve ürün için gerekli DMBGN oturumu ve teklif öncesi davranış verisi bulunmuyor."
        )

    now = datetime.now(ISTANBUL)
    day = now.date()
    start_iso = f"{day.isoformat()}T00:00:00+03:00"
    end_iso = f"{(day + timedelta(days=1)).isoformat()}T00:00:00+03:00"
    now_iso = now.replace(microsecond=0).isoformat()
    batch_id = "magaza-" + uuid4().hex[:16]

    rows = [
        {
            "satir_anahtari": f"aday-{idx}",
            "musteri_id": customer_id,
            "urun_id": row["urun_id"],
            "kampanya_id": row["kampanya_id"],
            "kombinasyon_id": row["kombinasyon_id"],
            "kupon_id": row["kupon_id"],
            "indirim_tutari": row["indirim_tutari"],
            "minimum_sepet_tutari": row["minimum_sepet_tutari"],
            "para_birimi": row["para_birimi"],
            "gecerlilik_baslangici": start_iso,
            "gecerlilik_bitisi": end_iso,
        }
        for idx, row in enumerate(eligible, 1)
    ]
    batch = {
        "sozlesme_surumu": 1,
        "parti_id": batch_id,
        "veri_alani": "vtysp",
        "kaynak": "elle",
        "olusturma_zamani": now_iso,
        "teklif_kesimi": now_iso,
        "satirlar": rows,
    }
    try:
        scored = score_batch(dsn, batch, scorer=scorer or score_sessions, visit=visit)
    except ModelOfferError as exc:
        raise ProfileValidationError(str(exc)) from exc

    return {
        "kaynak_turu": "sabit_dmbgn",
        "kaynak_etiketi": "Vitrin davranışları" if scored["veri_turu"] == "vitrin" else "DMBGN sabit model yeniden puanlaması",
        "parti": scored["parti"],
        "kosu_id": scored["sonuc"]["kosu_id"],
        "urun_id": product_id,
        "urun_adi": eligible[0]["urun_adi"],
        "kaydedildi": bool(scored["sonuc"].get("kaydedildi")),
        "secilen_adaylar": True,
        "uygun_kupon_sayisi": len(eligible),
        "sonuc": scored["sonuc"],
    }
