"""Doğrulanmış ham DMBGN (kdd_data.pkl.zip) arşivini eksiksiz biçimde kaynak şemasına aktarır.

vtysp proje şemasından tamamen bağımsızdır: hiçbir satır, kolon, değer veya
kombinasyon elenmez ya da NULL'a çevrilmez.
"""
import argparse
import hashlib
import os
import pickle
from pathlib import Path
from zipfile import ZipFile

import pandas as pd
import psycopg
from autokdd.db import connect as db_connect

DATA_HASH = "664496193144557f9260bf68caf3ebf8fe712c4c1800addfc2d1542cb600ba82"
ARCHIVE_ID = "dmbgn-kdd-" + DATA_HASH[:16]

LOG_COLUMNS = (
    "session_id", "label", "user_id", "promotion_id", "voucher_min_spend",
    "voucher_discount", "voucher_collect_time", "voucher_redeem_time",
    "campaign_name", "user_age_level", "user_gender", "user_purchase_level",
    "user_trd__orders_cnt_hist", "user_trd__actual_gmv_usd_hist",
    "user_trd__orders_cnt_platform_discount_hist", "user_trd__max_gmv_usd_hist",
    "user_trd__avg_gmv_usd_hist", "user_trd__min_gmv_usd_hist", "dtype",
)
EVENT_COLUMNS = (
    "label", "session_id", "promotion_id", "voucher_min_spend",
    "voucher_discount_amount", "voucher_collect_time", "item_id",
    "action_type", "type", "rk", "action_time", "item_category_id",
    "item_brand_id", "item_price_level",
)
ITEM_COLUMNS = (
    "item_id", "atc_emb", "ord_emb", "brand_id", "shop_id", "price_level",
)


def read_archive(path):
    path = Path(path)
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != DATA_HASH:
        raise ValueError("DMBGN arşiv özeti uyuşmuyor; veri okunmadı.")
    with ZipFile(path) as archive, archive.open("kdd_data.pkl") as source:
        frames = tuple(pickle.load(source) for _ in range(3))
    if not all(isinstance(frame, pd.DataFrame) for frame in frames):
        raise ValueError("DMBGN veri çerçeveleri okunamadı.")
    return frames, digest, path.name


def _scalar(value):
    if pd.isna(value):
        return None
    return value.item() if hasattr(value, "item") else value


def _records(frame, columns):
    missing = set(columns) - set(frame.columns)
    extra = set(frame.columns) - set(columns)
    if missing:
        raise ValueError("Eksik kolonlar: " + ", ".join(sorted(missing)))
    if extra:
        raise ValueError("Beklenmeyen (aktarılmayan) kolonlar: " + ", ".join(sorted(extra)))
    for row in frame.loc[:, list(columns)].itertuples(index=False, name=None):
        yield tuple(_scalar(value) for value in row)


def import_raw_frames(conn, logs, events, items, archive_id=ARCHIVE_ID,
                      digest=DATA_HASH, filename="kdd_data.pkl.zip"):
    """Üç ham DMBGN tablosunu kayıpsız ve atomik biçimde kaynak şemasına yazar."""
    counts = (len(logs), len(events), len(items))
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(8042027002)")
        existing = conn.execute("""
            SELECT sha256, oturum_satir_sayisi, davranis_satir_sayisi, urun_satir_sayisi
            FROM kaynak.dmbgn_arsiv WHERE arsiv_id = %s
        """, (archive_id,)).fetchone()
        if existing:
            if existing != (digest, *counts):
                raise ValueError("kaynak.dmbgn_arsiv kaydı farklı içerikle mevcut.")
            return {
                "zaten_aktarildi": True,
                "oturum": counts[0],
                "davranis": counts[1],
                "urun": counts[2],
            }

        conn.execute("""
            INSERT INTO kaynak.dmbgn_arsiv
                (arsiv_id, dosya_adi, sha256, oturum_satir_sayisi, davranis_satir_sayisi, urun_satir_sayisi)
            VALUES (%s, %s, %s, %s, %s, %s)
        """, (archive_id, filename, digest, *counts))

        with conn.cursor().copy("""
            COPY kaynak.dmbgn_ham_oturumlar (
                arsiv_id, satir_no, session_id, label, user_id, promotion_id,
                voucher_min_spend, voucher_discount, voucher_collect_time,
                voucher_redeem_time, campaign_name, user_age_level, user_gender,
                user_purchase_level, user_trd__orders_cnt_hist,
                user_trd__actual_gmv_usd_hist, user_trd__orders_cnt_platform_discount_hist,
                user_trd__max_gmv_usd_hist, user_trd__avg_gmv_usd_hist,
                user_trd__min_gmv_usd_hist, dtype
            ) FROM STDIN
        """) as copy:
            for idx, row in enumerate(_records(logs, LOG_COLUMNS), 1):
                (session_id, label, user_id, promotion_id, min_spend, discount,
                 collect_time, redeem_time, campaign_name, *rest) = row
                copy.write_row((
                    archive_id, idx, str(session_id), int(label), str(user_id),
                    str(promotion_id), int(min_spend), int(discount),
                    int(collect_time),
                    int(redeem_time) if redeem_time is not None else None,
                    str(campaign_name), *rest,
                ))

        with conn.cursor().copy("""
            COPY kaynak.dmbgn_ham_davranislar (
                arsiv_id, satir_no, label, session_id, promotion_id,
                voucher_min_spend, voucher_discount_amount, voucher_collect_time,
                item_id, action_type, type, rk, action_time,
                item_category_id, item_brand_id, item_price_level
            ) FROM STDIN
        """) as copy:
            for idx, row in enumerate(_records(events, EVENT_COLUMNS), 1):
                (label, session_id, promotion_id, min_spend, discount_amount,
                 collect_time, item_id, action_type, typ, rk, action_time,
                 cat_id, brand_id, price_level) = row
                copy.write_row((
                    archive_id, idx, int(label), str(session_id), str(promotion_id),
                    int(min_spend), int(discount_amount), int(collect_time),
                    str(item_id), str(action_type), str(typ), int(rk),
                    int(action_time), int(cat_id), int(brand_id), price_level,
                ))

        with conn.cursor().copy("""
            COPY kaynak.dmbgn_ham_urunler (
                arsiv_id, satir_no, item_id, atc_emb, ord_emb,
                brand_id, shop_id, price_level
            ) FROM STDIN
        """) as copy:
            for idx, (item_id, atc_emb, ord_emb, brand_id, shop_id, price_level) in enumerate(
                _records(items, ITEM_COLUMNS), 1
            ):
                copy.write_row((
                    archive_id, idx, str(item_id), atc_emb, ord_emb,
                    int(brand_id), shop_id, price_level,
                ))

    return {
        "zaten_aktarildi": False,
        "oturum": counts[0],
        "davranis": counts[1],
        "urun": counts[2],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dosya", required=True, help="Doğrulanacak kdd_data.pkl.zip yolu")
    args = parser.parse_args()
    dsn = os.environ.get("VTYS_DEMO_DSN")
    if not dsn:
        parser.error("VTYS_DEMO_DSN gerekli")
    (logs, events, items), digest, filename = read_archive(args.dosya)
    with db_connect(dsn) as conn:
        print(import_raw_frames(conn, logs, events, items, digest=digest, filename=filename), flush=True)


if __name__ == "__main__":
    main()
