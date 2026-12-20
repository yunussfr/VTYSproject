"""Doğrulanmış DMBGN arşivini kaynak şemasına eksiksiz aktarır ve vtysp müşteri profillerini eşitler."""
import argparse
import os

import psycopg
from autokdd.db import connect as db_connect

from .kaynak_yukle import (
    ARCHIVE_ID,
    DATA_HASH,
    EVENT_COLUMNS,
    ITEM_COLUMNS,
    LOG_COLUMNS,
    import_raw_frames,
    read_archive as _read_raw_archive,
)


def read_archive(path):
    frames, _digest, _filename = _read_raw_archive(path)
    return frames


def import_frames(conn, logs, events, items, archive_id=ARCHIVE_ID, digest=DATA_HASH):
    """Üç ham tabloyu kaynak şemasına tek işlemde yükler ve vtysp profillerini eşitler."""
    with conn.transaction():
        result = import_raw_frames(conn, logs, events, items, archive_id=archive_id, digest=digest)
        if not result["zaten_aktarildi"]:
            _sync_customer_profiles(conn, archive_id)
            _sync_product_shops(conn, archive_id)
    return result


def _sync_customer_profiles(conn, archive_id):
    """kaynak.dmbgn_ham_oturumlar'daki profil ve sipariş istatistiklerini vtysp.musteri_profilleri ile eşitler."""
    conn.execute("""
        INSERT INTO vtysp.musteri_profilleri (
            musteri_id, ad_soyad, cinsiyet, yas_seviyesi, alisveris_seviyesi,
            alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
            en_yuksek_siparis, en_dusuk_siparis, profil_kaynagi, guncelleme_zamani
        )
        SELECT DISTINCT ON (k.musteri_id)
            k.musteri_id,
            CASE WHEN k.musteri_id = 'demo-musteri-001' THEN 'Örnek Müşteri 2'
                 ELSE 'Müşteri ' || s.user_id END,
            CASE WHEN s.user_gender IN ('0', '1', 'default') THEN s.user_gender ELSE NULL END,
            CASE WHEN s.user_age_level IS NOT NULL AND round(s.user_age_level)::int BETWEEN 0 AND 8
                 THEN round(s.user_age_level)::smallint ELSE NULL END,
            CASE WHEN s.user_purchase_level IS NOT NULL AND round(s.user_purchase_level)::int IN (-1,1,2,3,4,5,6,7,8,9,10)
                 THEN round(s.user_purchase_level)::smallint ELSE NULL END,
            greatest(0, coalesce(round(s.user_trd__orders_cnt_hist)::int, 0)),
            greatest(0, coalesce(round(s.user_trd__avg_gmv_usd_hist::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.user_trd__actual_gmv_usd_hist::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.user_trd__orders_cnt_platform_discount_hist)::int, 0)),
            greatest(0, coalesce(round(s.user_trd__max_gmv_usd_hist::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.user_trd__min_gmv_usd_hist::numeric, 2), 0.00)),
            'dmbgn',
            now()
        FROM kaynak.dmbgn_ham_oturumlar s
        JOIN vtysp.kullanicilar k ON k.kaynak = 'dmbgn' AND k.kaynak_kullanici_id = s.user_id
        WHERE s.arsiv_id = %s
        ORDER BY k.musteri_id, s.voucher_collect_time DESC, s.satir_no DESC
        ON CONFLICT (musteri_id) DO UPDATE SET
            cinsiyet = COALESCE(vtysp.musteri_profilleri.cinsiyet, EXCLUDED.cinsiyet),
            yas_seviyesi = COALESCE(vtysp.musteri_profilleri.yas_seviyesi, EXCLUDED.yas_seviyesi),
            alisveris_seviyesi = COALESCE(vtysp.musteri_profilleri.alisveris_seviyesi, EXCLUDED.alisveris_seviyesi),
            alisveris_sikligi = EXCLUDED.alisveris_sikligi,
            ortalama_sepet = EXCLUDED.ortalama_sepet,
            toplam_siparis = EXCLUDED.toplam_siparis,
            indirimli_siparis_sayisi = EXCLUDED.indirimli_siparis_sayisi,
            en_yuksek_siparis = EXCLUDED.en_yuksek_siparis,
            en_dusuk_siparis = EXCLUDED.en_dusuk_siparis,
            guncelleme_zamani = now()
    """, (archive_id,))


def _sync_product_shops(conn, archive_id):
    """kaynak.dmbgn_ham_urunler'deki baskın shop_id değerlerini vtysp.urunler.magaza_id kolonuna aktarır."""
    conn.execute("""
        WITH baskin_magaza AS (
            SELECT DISTINCT ON (item_id)
                   item_id,
                   (shop_id::bigint)::text AS magaza_id
            FROM (
                SELECT item_id, shop_id, count(*) AS n
                FROM kaynak.dmbgn_ham_urunler
                WHERE arsiv_id = %s AND shop_id IS NOT NULL
                GROUP BY item_id, shop_id
            ) s
            ORDER BY item_id, n DESC, shop_id ASC
        )
        UPDATE vtysp.urunler u
        SET magaza_id = b.magaza_id
        FROM baskin_magaza b
        WHERE u.kaynak = 'dmbgn'
          AND u.kaynak_urun_id = b.item_id
          AND u.magaza_id IS DISTINCT FROM b.magaza_id
    """, (archive_id,))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dosya", required=True, help="Doğrulanacak kdd_data.pkl.zip yolu")
    args = parser.parse_args()
    dsn = os.environ.get("VTYS_DEMO_DSN")
    if not dsn:
        parser.error("VTYS_DEMO_DSN gerekli")
    frames = read_archive(args.dosya)
    with db_connect(dsn) as conn:
        print(import_frames(conn, *frames), flush=True)


if __name__ == "__main__":
    main()
