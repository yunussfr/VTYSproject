"""Doğrulanmış DMBGN arşivinin üç veri kümesini PostgreSQL'e aktarır."""
import argparse
import hashlib
import os
import pickle
from pathlib import Path
from zipfile import ZipFile

import pandas as pd
import psycopg


DATA_HASH = "664496193144557f9260bf68caf3ebf8fe712c4c1800addfc2d1542cb600ba82"
ARCHIVE_ID = "dmbgn-kdd-" + DATA_HASH[:16]
LOG_COLUMNS = (
    "session_id", "user_id", "promotion_id", "campaign_name", "voucher_min_spend", "voucher_discount",
    "voucher_collect_time", "voucher_redeem_time", "label", "dtype", "user_age_level", "user_gender",
    "user_purchase_level", "user_trd__orders_cnt_hist", "user_trd__actual_gmv_usd_hist",
    "user_trd__orders_cnt_platform_discount_hist", "user_trd__max_gmv_usd_hist",
    "user_trd__avg_gmv_usd_hist", "user_trd__min_gmv_usd_hist",
)
EVENT_COLUMNS = ("session_id", "promotion_id", "voucher_min_spend", "voucher_discount_amount",
                 "voucher_collect_time", "item_id", "action_type", "type", "rk", "action_time",
                 "item_category_id", "item_brand_id", "item_price_level", "label")
ITEM_COLUMNS = ("item_id", "atc_emb", "ord_emb", "brand_id", "shop_id", "price_level")


def read_archive(path):
    path = Path(path)
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != DATA_HASH:
        raise ValueError("DMBGN arşiv özeti uyuşmuyor; veri okunmadı.")
    # Yalnız sabit SHA-256 özeti doğrulanmış kaynağın pickle dosyası açılır.
    with ZipFile(path) as archive, archive.open("kdd_data.pkl") as source:
        frames = tuple(pickle.load(source) for _ in range(3))
    if not all(isinstance(frame, pd.DataFrame) for frame in frames):
        raise ValueError("DMBGN veri çerçeveleri okunamadı.")
    return frames


def _scalar(value):
    if pd.isna(value):
        return None
    return value.item() if hasattr(value, "item") else value


def _records(frame, columns):
    missing = set(columns) - set(frame.columns)
    if missing:
        raise ValueError("DMBGN arşivinde gerekli sütunlar eksik: " + ", ".join(sorted(missing)))
    for row in frame.loc[:, list(columns)].itertuples(index=False, name=None):
        yield tuple(_scalar(value) for value in row)


def import_frames(conn, logs, events, items, archive_id=ARCHIVE_ID, digest=DATA_HASH):
    """Üç tabloyu tek işlemde yükler; aynı doğrulanmış arşivi tekrar çoğaltmaz."""
    counts = (len(logs), len(events), len(items))
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(8042027001)")
        existing = conn.execute("""
            SELECT sha256, oturum_sayisi, davranis_sayisi, urun_sayisi
            FROM vtysp.dmbgn_kaynak_arsivleri WHERE arsiv_id=%s
        """, (archive_id,)).fetchone()
        if existing:
            if existing != (digest, *counts):
                raise ValueError("Arşiv kimliği farklı içerikle kayıtlı.")
            return {"zaten_aktarildi": True, "oturum": counts[0], "davranis": counts[1], "urun": counts[2]}
        users = dict(conn.execute("""
            SELECT kaynak_kullanici_id, musteri_id FROM vtysp.kullanicilar WHERE kaynak='dmbgn'
        """).fetchall())
        if not set(logs["user_id"].astype(str)).issubset(users):
            raise ValueError("Önce DMBGN müşteri ve skor arşivini aktarın.")
        conn.execute("""
            INSERT INTO vtysp.dmbgn_kaynak_arsivleri (arsiv_id,sha256,oturum_sayisi,davranis_sayisi,urun_sayisi)
            VALUES (%s,%s,%s,%s,%s)
        """, (archive_id, digest, *counts))
        with conn.cursor().copy("""
            COPY vtysp.dmbgn_kaynak_oturumlari (arsiv_id,satir_no,oturum_id,musteri_id,kaynak_musteri_id,
                kaynak_kupon_id,kampanya,minimum_sepet,indirim,toplama_sirasi,kullanim_sirasi,kullanildi,
                veri_bolumu,yas_seviyesi,cinsiyet,alisveris_seviyesi,siparis_sayisi,toplam_siparis,
                indirimli_siparis_sayisi,en_yuksek_siparis,ortalama_siparis,en_dusuk_siparis) FROM STDIN
        """) as copy:
            for index, row in enumerate(_records(logs, LOG_COLUMNS), 1):
                session, user, coupon, campaign, minimum, discount, collected, redeemed, label, *rest = row
                copy.write_row((archive_id, index, str(session), users[str(user)], str(user), str(coupon), campaign,
                                minimum, discount, int(collected), int(redeemed) if label and redeemed is not None else None,
                                bool(label), *rest))
        with conn.cursor().copy("""
            COPY vtysp.dmbgn_kaynak_davranislari (arsiv_id,satir_no,oturum_id,kaynak_kupon_id,
                minimum_sepet,indirim,toplama_sirasi,kaynak_urun_id,davranis,asama,sira,davranis_sirasi,
                kategori_id,marka_id,fiyat_seviyesi,kullanildi) FROM STDIN
        """) as copy:
            for index, row in enumerate(_records(events, EVENT_COLUMNS), 1):
                session, coupon, minimum, discount, collected, item, action, phase, rank, instant, *rest = row
                category, brand, price, label = rest
                copy.write_row((archive_id, index, str(session), str(coupon), minimum, discount, int(collected),
                                str(item), action, phase, rank, int(instant), category, brand, price, bool(label)))
        with conn.cursor().copy("""
            COPY vtysp.dmbgn_kaynak_urunleri (arsiv_id,satir_no,kaynak_urun_id,sepet_gommesi,siparis_gommesi,
                marka_id,magaza_id,fiyat_seviyesi) FROM STDIN
        """) as copy:
            for index, (item, cart, order, brand, shop, price) in enumerate(_records(items, ITEM_COLUMNS), 1):
                copy.write_row((archive_id, index, str(item), cart, order, brand, shop, price))
        _sync_customer_profiles(conn, archive_id)
    return {"zaten_aktarildi": False, "oturum": counts[0], "davranis": counts[1], "urun": counts[2]}


def _sync_customer_profiles(conn, archive_id):
    """DMBGN oturumlarındaki müşteri profil ve sipariş istatistiklerini musteri_profilleri tablosuna aktarır."""
    conn.execute("""
        INSERT INTO vtysp.musteri_profilleri (
            musteri_id, ad_soyad, cinsiyet, yas_seviyesi, alisveris_seviyesi,
            alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
            en_yuksek_siparis, en_dusuk_siparis, profil_kaynagi, guncelleme_zamani
        )
        SELECT DISTINCT ON (s.musteri_id)
            s.musteri_id,
            CASE WHEN s.musteri_id = 'demo-musteri-001' THEN 'Örnek Müşteri 2'
                 ELSE 'Müşteri ' || s.kaynak_musteri_id END,
            CASE WHEN s.cinsiyet IN ('0', '1', 'default') THEN s.cinsiyet ELSE NULL END,
            CASE WHEN s.yas_seviyesi IS NOT NULL AND round(s.yas_seviyesi)::int BETWEEN 0 AND 8
                 THEN round(s.yas_seviyesi)::smallint ELSE NULL END,
            CASE WHEN s.alisveris_seviyesi IS NOT NULL AND round(s.alisveris_seviyesi)::int IN (-1,1,2,3,4,5,6,7,8,9,10)
                 THEN round(s.alisveris_seviyesi)::smallint ELSE NULL END,
            greatest(0, coalesce(round(s.siparis_sayisi)::int, 0)),
            greatest(0, coalesce(round(s.ortalama_siparis::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.toplam_siparis::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.indirimli_siparis_sayisi)::int, 0)),
            greatest(0, coalesce(round(s.en_yuksek_siparis::numeric, 2), 0.00)),
            greatest(0, coalesce(round(s.en_dusuk_siparis::numeric, 2), 0.00)),
            'dmbgn',
            now()
        FROM vtysp.dmbgn_kaynak_oturumlari s
        WHERE s.arsiv_id = %s
        ORDER BY s.musteri_id, s.toplama_sirasi DESC, s.satir_no DESC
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dosya", required=True, help="Doğrulanacak kdd_data.pkl.zip yolu")
    args = parser.parse_args()
    dsn = os.environ.get("VTYS_DEMO_DSN")
    if not dsn:
        parser.error("VTYS_DEMO_DSN gerekli")
    frames = read_archive(args.dosya)
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        print(import_frames(conn, *frames), flush=True)


if __name__ == "__main__":
    main()
