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
from psycopg.rows import dict_row

from .demo import process
from .elle import CATALOG, ROOT
from .queries import query
from .teklif import archive_options
from .uzay import CLUSTERS

PROFILE_SCHEMA = json.loads((ROOT / "contracts/musteri-profil-v1.schema.json").read_text(encoding="utf-8"))
PROFILE_VALIDATOR = Draft202012Validator(PROFILE_SCHEMA, format_checker=FormatChecker())
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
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
        "SELECT 1 FROM demo.musteri_uzay_koordinatlari WHERE musteri_id=%s",
        (customer_id,),
    ).fetchone()
    if exists:
        cluster_id = TIER_TO_CLUSTER.get(tier, 2)
        cluster = CLUSTERS[cluster_id]
        query(
            conn,
            "uzay_segment_guncelle",
            """
            UPDATE demo.musteri_uzay_koordinatlari
            SET cluster_id=%s, segment_adi=%s, segment_etiketi=%s, guncelleme_zamani=now()
            WHERE musteri_id=%s
            """,
            (cluster["id"], cluster["ad"], cluster["etiket"], customer_id),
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
        INSERT INTO demo.musteri_uzay_koordinatlari
            (musteri_id, x, y, z, uniqueness_score, cluster_id, segment_adi, segment_etiketi)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (musteri_id) DO NOTHING
        """,
        (customer_id, x, y, z, uniqueness, cluster["id"], cluster["ad"], cluster["etiket"]),
    )

    neighbors = query(
        conn,
        "uzay_yeni_komsular",
        """
        SELECT musteri_id, x, y, z
        FROM demo.musteri_uzay_koordinatlari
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
            INSERT INTO demo.musteri_korelasyon_baglari (kaynak_musteri_id, hedef_musteri_id, weight)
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
            "ortalama_sepet": 0.0,
            "alisveris_sikligi": 0,
            "notlar": None,
            "kaynak": None,
            "kaynak_kullanici_id": None,
            "uzay": None,
            "istatistik": {
                "model_tahmin_sayisi": 0,
                "elle_aday_sayisi": 0,
                "elle_parti_sayisi": 0,
                "kabul_edilen_teklif": 0,
                "toplam_puan": 0,
            },
        }

    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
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
                p.ortalama_sepet,
                p.alisveris_sikligi,
                p.notlar,
                p.olusturma_zamani,
                p.guncelleme_zamani,
                u.x,
                u.y,
                u.z,
                u.uniqueness_score,
                u.cluster_id,
                u.segment_adi,
                u.segment_etiketi
            FROM demo.kullanicilar k
            LEFT JOIN demo.musteri_profilleri p USING (musteri_id)
            LEFT JOIN demo.musteri_uzay_koordinatlari u USING (musteri_id)
            WHERE k.musteri_id = %s
            """,
            (customer_id,),
        ).fetchone()

        stats = query(
            conn,
            "musteri_profil_istatistik",
            """
            SELECT
                (SELECT count(*) FROM demo.parti_satirlari r
                 JOIN demo.skorlar s USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s AND s.tur IN ('hazir_dmbgn', 'sabit_dmbgn')) AS model_tahmin_sayisi,
                (SELECT count(*) FROM demo.parti_satirlari r
                 JOIN demo.veri_partileri vp USING (parti_id)
                 WHERE r.musteri_id=%(cid)s AND vp.kaynak='elle') AS elle_aday_sayisi,
                (SELECT count(DISTINCT r.parti_id) FROM demo.parti_satirlari r
                 JOIN demo.veri_partileri vp USING (parti_id)
                 WHERE r.musteri_id=%(cid)s AND vp.kaynak='elle') AS elle_parti_sayisi,
                (SELECT count(*) FROM demo.atamalar a
                 JOIN demo.teklifler t USING (teklif_id)
                 JOIN demo.skorlar s USING (skor_id)
                 JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s) AS kabul_edilen_teklif,
                (SELECT coalesce(sum(o.puan), 0) FROM demo.oduller o
                 JOIN demo.atamalar a USING (teklif_id)
                 JOIN demo.teklifler t USING (teklif_id)
                 JOIN demo.skorlar s USING (skor_id)
                 JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
                 WHERE r.musteri_id=%(cid)s) AS toplam_puan,
                (SELECT count(*) FROM demo.musteri_korelasyon_baglari
                 WHERE kaynak_musteri_id=%(cid)s OR hedef_musteri_id=%(cid)s) AS uzay_bag_sayisi
            """,
            {"cid": customer_id},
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
            "ortalama_sepet": 0.0,
            "alisveris_sikligi": 0,
            "notlar": None,
            "kaynak": None,
            "kaynak_kullanici_id": None,
            "uzay": None,
            "istatistik": {
                "model_tahmin_sayisi": 0,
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
        "ortalama_sepet": _serial(row["ortalama_sepet"]) if row["ortalama_sepet"] is not None else 0.0,
        "alisveris_sikligi": int(row["alisveris_sikligi"]) if row["alisveris_sikligi"] is not None else 0,
        "notlar": row["notlar"],
        "olusturma_zamani": _serial(row["olusturma_zamani"]),
        "guncelleme_zamani": _serial(row["guncelleme_zamani"]),
        "kaynak": row["kaynak"],
        "kaynak_kullanici_id": row["kaynak_kullanici_id"],
        "uzay": uzay,
        "istatistik": {
            "model_tahmin_sayisi": int(stats["model_tahmin_sayisi"]),
            "elle_aday_sayisi": int(stats["elle_aday_sayisi"]),
            "elle_parti_sayisi": int(stats["elle_parti_sayisi"]),
            "kabul_edilen_teklif": int(stats["kabul_edilen_teklif"]),
            "toplam_puan": int(stats["toplam_puan"]),
        },
    }


# Müşteri vitrinden yalnız kendi iletişim bilgilerini, mağaza panelden bunlara ek olarak
# üyelik seviyesi ve notları yazar. Ortalama sepet ve alışveriş sıklığı elle girilmez.
CUSTOMER_FIELDS = ("ad_soyad", "eposta", "telefon", "sehir", "tercih_kategori")
STORE_FIELDS = CUSTOMER_FIELDS + ("uyelik_seviyesi", "notlar")
PROFILE_SCOPES = {"musteri": CUSTOMER_FIELDS, "magaza": STORE_FIELDS}


def save_customer_profile(dsn, raw_payload, kapsam="magaza"):
    payload = validate_profile_payload(raw_payload)
    if not dsn:
        raise ProfileValidationError("PostgreSQL bağlantısı olmadan müşteri hesabı kaydedilemez.")
    fields = PROFILE_SCOPES[kapsam]
    columns = ", ".join(fields)
    values = ", ".join(f"%({name})s" for name in fields)
    updates = ", ".join(f"{name} = EXCLUDED.{name}" for name in fields)

    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn, conn.transaction():
        inserted = query(
            conn,
            "musteri_hesap_ekle",
            "INSERT INTO demo.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT (musteri_id) DO NOTHING",
            (payload["musteri_id"],),
        )
        is_new = inserted.rowcount == 1
        stored = query(
            conn,
            f"musteri_profil_kaydet_{kapsam}",
            f"""
            INSERT INTO demo.musteri_profilleri (musteri_id, {columns}, guncelleme_zamani)
            VALUES (%(musteri_id)s, {values}, now())
            ON CONFLICT (musteri_id) DO UPDATE SET {updates}, guncelleme_zamani = now()
            RETURNING uyelik_seviyesi, ortalama_sepet, alisveris_sikligi
            """,
            payload,
        ).fetchone()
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


def customer_manual_batches(dsn, customer_id, limit=25):
    if not dsn or not customer_id:
        return []
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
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
                (SELECT t.karar FROM demo.teklifler t WHERE t.skor_id = s.skor_id ORDER BY t.sira DESC LIMIT 1) AS son_karar
            FROM demo.veri_partileri p
            JOIN demo.parti_satirlari r USING (parti_id)
            JOIN demo.urunler u USING (urun_id)
            JOIN demo.kombinasyonlar k USING (kombinasyon_id)
            JOIN demo.kampanyalar c USING (kampanya_id)
            LEFT JOIN demo.skorlar s USING (parti_id, satir_anahtari)
            WHERE p.kaynak = 'elle' AND r.musteri_id = %s
            ORDER BY p.olusturma_zamani DESC, p.parti_id DESC, r.satir_anahtari
            LIMIT %s
            """,
            (customer_id, limit * 8),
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
        return {"dmbgn": None, "ornek_dmbgn_musteriler": [], "elle_partiler": []}

    dmbgn = archive_options(dsn, customer_id)
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        if dmbgn and dmbgn.get("adaylar"):
            adaylar = dmbgn["adaylar"]
            combo_ids = list({a["kombinasyon_id"] for a in adaylar})
            combo_map = {}
            if combo_ids:
                combo_rows = query(
                    conn,
                    "dmbgn_kampanya_map",
                    "SELECT kombinasyon_id, kampanya_id FROM demo.kombinasyonlar WHERE kombinasyon_id = ANY(%s)",
                    (combo_ids,),
                ).fetchall()
                combo_map = {r["kombinasyon_id"]: r["kampanya_id"] for r in combo_rows}
            for a in adaylar:
                a["kampanya_id"] = combo_map.get(a["kombinasyon_id"], a["kombinasyon_id"])
            top = adaylar[0]
            dmbgn["ozet"] = {
                "toplam_tahmin": len(adaylar),
                "en_yuksek_skor": float(top["skor"]),
                "onerilen_kupon": top["kupon_id"],
                "onerilen_kampanya": top["kampanya_id"],
                "skor_kaynagi": top.get("skor_kaynagi"),
                "model_kosu_id": top.get("model_kosu_id"),
                "urun_id": top.get("urun_id"),
                "urun_adi": top.get("urun_adi") or "Demo ürünü",
            }

        samples = query(
            conn,
            "ornek_dmbgn_musteriler",
            """
            SELECT r.musteri_id, count(*) AS tahmin_sayisi, max(s.skor)::float8 AS en_yuksek_skor
            FROM demo.parti_satirlari r
            JOIN demo.skorlar s USING (parti_id, satir_anahtari)
            WHERE s.tur = 'hazir_dmbgn'
            GROUP BY r.musteri_id
            ORDER BY (r.musteri_id = 'demo-musteri-001') DESC, count(*) DESC, r.musteri_id
            LIMIT 6
            """,
            (),
        ).fetchall()

    elle_partiler = customer_manual_batches(dsn, customer_id, limit=12)
    return {
        "dmbgn": dmbgn,
        "ornek_dmbgn_musteriler": [
            {
                "musteri_id": s["musteri_id"],
                "tahmin_sayisi": int(s["tahmin_sayisi"]),
                "en_yuksek_skor": float(s["en_yuksek_skor"]),
            }
            for s in samples
        ],
        "elle_partiler": elle_partiler,
    }


def storefront_offer_source(dsn, customer_id, product_id=""):
    """Mağaza vitrininde aktif müşteri için PostgreSQL'de hazır kayıtlı teklif partisi arar."""
    if not dsn or not customer_id:
        return None
    product_id = (product_id or "").strip()

    # 1) Önce müşterinin panelden kaydedilmiş skorlu elle partilerine bak
    batches = customer_manual_batches(dsn, customer_id, limit=15)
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
            }

    # 2) Müşterinin DMBGN model tahminleri varsa onları sun
    if not product_id or product_id == "demo-urun-001":
        dmbgn = archive_options(dsn, customer_id)
        if dmbgn and dmbgn.get("adaylar"):
            return {
                "kaynak_turu": "dmbgn",
                "kaynak_etiketi": "DMBGN model tahmini",
                "parti": dmbgn["parti"],
                "kosu_id": dmbgn["kosu_id"],
                "urun_id": "demo-urun-001",
                "urun_adi": dmbgn["adaylar"][0].get("urun_adi") or "Demo ürünü",
                "kaydedildi": True,
                "secilen_adaylar": False,
            }
    return None


STOREFRONT_COUPONS = 3


def _product_coupons(dsn, product_id):
    """DMBGN ürününde, ürünün kupon oturumlarında en çok görüldüğü kombinasyonların atanabilir kuponları."""
    if not dsn:
        raise ProfileValidationError("Bu ürün için kupon hazırlamak PostgreSQL bağlantısı gerektirir.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        rows = query(conn, "vitrin_urun_kuponlari", """
            SELECT DISTINCT ON (uc.oturum_davranisi, k.kombinasyon_id)
                   u.ad AS urun_adi, uc.urun_id, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari, c.para_birimi
            FROM demo.urun_kombinasyonlari uc
            JOIN demo.urunler u USING (urun_id)
            JOIN demo.kombinasyonlar k USING (kombinasyon_id)
            JOIN demo.kampanyalar c USING (kampanya_id)
            JOIN demo.kuponlar q USING (kombinasyon_id)
            WHERE uc.urun_id = %s AND q.atanabilir AND c.aktif
            ORDER BY uc.oturum_davranisi DESC NULLS LAST, k.kombinasyon_id, q.kupon_id
            LIMIT %s
        """, (product_id, STOREFRONT_COUPONS)).fetchall()
    if not rows:
        raise ProfileValidationError("Bu ürün için şu an kupon yok.")
    name = rows[0]["urun_adi"]
    return [{key: row[key] for key in ("urun_id", "kampanya_id", "kombinasyon_id", "kupon_id", "indirim_tutari",
                                       "minimum_sepet_tutari", "para_birimi")} for row in rows], name


def generate_storefront_offer(dsn, customer_id, product_id="b02-urun"):
    """Aktif müşteri hesabı adına PostgreSQL'de kalıcı bir mağaza teklif partisi üretir."""
    customer_id = (customer_id or "").strip()
    product_id = (product_id or "b02-urun").strip()
    if not customer_id or not re.fullmatch(r"[a-zA-Z0-9_-]{2,64}", customer_id):
        raise ProfileValidationError("Geçerli bir müşteri kimliği gereklidir.")

    if product_id in ("b02-urun", "demo-urun-001"):
        coupons = ["kupon-b02-a", "kupon-b02-b", "kupon-b02-c"] if product_id == "b02-urun" else [
            "demo-kupon-344",
            "demo-kupon-319",
        ]
        bases = [CATALOG[coupon_id] for coupon_id in coupons]
        product_name = "Örnek kahve seti" if product_id == "b02-urun" else "Demo ürünü"
    else:
        bases, product_name = _product_coupons(dsn, product_id)
    now = datetime.now(ISTANBUL)
    day = now.date()
    start_iso = f"{day.isoformat()}T00:00:00+03:00"
    end_iso = f"{(day + timedelta(days=1)).isoformat()}T00:00:00+03:00"
    now_iso = now.replace(microsecond=0).isoformat()
    batch_id = "magaza-" + uuid4().hex[:16]

    rng = random.Random(f"magaza-{customer_id}-{product_id}-{batch_id}")
    rows = []
    for idx, base in enumerate(bases, 1):
        score = round(0.55 + rng.random() * 0.37, 2)
        rows.append(
            dict(
                base,
                satir_anahtari=f"aday-{idx}",
                musteri_id=customer_id,
                gecerlilik_baslangici=start_iso,
                gecerlilik_bitisi=end_iso,
                skor_bilgisi={
                    "skor": score,
                    "tur": "temsili",
                    "skor_hedefi": "voucher_redeemed_if_collected",
                    "skor_kaynagi": "magaza-vitrini",
                    "kosu_id": batch_id,
                    "skor_zamani": now_iso,
                },
            )
        )

    batch = {
        "sozlesme_surumu": 1,
        "parti_id": batch_id,
        "veri_alani": "demo",
        "kaynak": "elle",
        "olusturma_zamani": now_iso,
        "teklif_kesimi": now_iso,
        "satirlar": rows,
    }
    result = process([batch], dsn)[0]
    if result["durum"] != "dogrulandi":
        raise ProfileValidationError("Mağaza teklifi hazırlanamadı.")

    return {
        "kaynak_turu": "magaza_demo",
        "kaynak_etiketi": "Hesaba özel hazırlanan vitrin teklifi",
        "parti": batch,
        "kosu_id": result["kosu_id"],
        "urun_id": product_id,
        "urun_adi": product_name,
        "kaydedildi": bool(result.get("kaydedildi")),
        "secilen_adaylar": True,
        "sonuc": result,
    }
