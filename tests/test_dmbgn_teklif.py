import os
import unittest
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import psycopg

from autokdd.dmbgn_kaynak import ARCHIVE_ID
from autokdd.dmbgn_teklif import (
    ISTANBUL,
    ModelOfferError,
    ModelUnavailable,
    RUN,
    eligible_coupons,
    score_batch,
)
from autokdd.katalog import products
from autokdd.teklif import handle

DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class DmbgnRescoreOfferTests(unittest.TestCase):
    def _seed_session(self, customer_id, source_user, src_coupon, src_campaign, min_spend, discount,
                      *, phase="bef", rank=1, action_seq=90, collect_seq=100):
        session_id = "s-" + uuid4().hex[:12]
        with psycopg.connect(DSN) as conn:
            conn.execute(
                "INSERT INTO vtysp.kullanicilar (musteri_id, kaynak, kaynak_kullanici_id) VALUES (%s, 'dmbgn', %s) ON CONFLICT DO NOTHING",
                (customer_id, source_user),
            )
            conn.execute("""
                INSERT INTO kaynak.dmbgn_arsiv (arsiv_id, dosya_adi, sha256, oturum_satir_sayisi, davranis_satir_sayisi, urun_satir_sayisi)
                VALUES (%s, 'test.pkl.zip', %s, 1, 1, 1)
                ON CONFLICT (arsiv_id) DO NOTHING
            """, (ARCHIVE_ID, "0" * 64))
            next_row = conn.execute(
                "SELECT coalesce(max(satir_no), 0) + 1 FROM kaynak.dmbgn_ham_oturumlar WHERE arsiv_id=%s",
                (ARCHIVE_ID,),
            ).fetchone()[0]
            conn.execute("""
                INSERT INTO kaynak.dmbgn_ham_oturumlar (
                    arsiv_id, satir_no, session_id, label, user_id, promotion_id,
                    voucher_min_spend, voucher_discount, voucher_collect_time,
                    campaign_name, dtype
                ) VALUES (%s, %s, %s, 0, %s, %s, %s, %s, %s, %s, 'test')
            """, (ARCHIVE_ID, next_row, session_id, source_user,
                  src_coupon, min_spend, discount, collect_seq, src_campaign))
            if phase is not None:
                next_ev = conn.execute(
                    "SELECT coalesce(max(satir_no), 0) + 1 FROM kaynak.dmbgn_ham_davranislar WHERE arsiv_id=%s",
                    (ARCHIVE_ID,),
                ).fetchone()[0]
                conn.execute("""
                    INSERT INTO kaynak.dmbgn_ham_davranislar (
                        arsiv_id, satir_no, label, session_id, promotion_id, voucher_min_spend,
                        voucher_discount_amount, voucher_collect_time, item_id, action_type,
                        type, rk, action_time, item_category_id, item_brand_id
                    ) VALUES (%s, %s, 0, %s, %s, %s, %s, %s, '0', 'cart', %s, %s, %s, 0, 0)
                """, (ARCHIVE_ID, next_ev, session_id, src_coupon, min_spend, discount,
                      collect_seq, phase, rank, action_seq))
        return session_id

    def test_only_eligible_coupons_and_products_are_returned_and_rescored(self):
        customer = "dmbgn-rescore-" + uuid4().hex[:8]
        source_user = "u-" + uuid4().hex[:8]
        # demo-kupon-344 (C1, 70/799): geçerli bef davranışı -> UYGUN
        valid_session = self._seed_session(customer, source_user, "344", "C1", 799, 70,
                                           phase="bef", rank=1, action_seq=90, collect_seq=100)
        # demo-kupon-319 (C1, 200/1999): yalnız aft davranışı -> UYGUN DEĞİL
        self._seed_session(customer, source_user, "319", "C1", 1999, 200,
                           phase="aft", rank=1, action_seq=110, collect_seq=100)

        rows = eligible_coupons(DSN, customer, "demo-urun-001")
        self.assertEqual([r["kupon_id"] for r in rows], ["demo-kupon-344"])
        self.assertEqual(rows[0]["oturum_id"], valid_session)

        # Ürün filtresi yalnız bu müşteri için uygun kuponu olan ürünleri döndürür
        eligible_prods = products(DSN, search="demo-urun-001", eligible_customer=customer)
        self.assertIn("demo-urun-001", [p["urun_id"] for p in eligible_prods["urunler"]])
        self.assertEqual(products(DSN, search="b02-urun", eligible_customer=customer)["toplam"], 0)

        now = datetime.now(ISTANBUL)
        day = now.date()
        batch = {
            "sozlesme_surumu": 1,
            "parti_id": "rescore-" + uuid4().hex[:12],
            "veri_alani": "vtysp",
            "kaynak": "elle",
            "olusturma_zamani": now.replace(microsecond=0).isoformat(),
            "teklif_kesimi": now.replace(microsecond=0).isoformat(),
            "satirlar": [{
                "satir_anahtari": "aday-1",
                "musteri_id": customer,
                "urun_id": "demo-urun-001",
                "kampanya_id": rows[0]["kampanya_id"],
                "kombinasyon_id": rows[0]["kombinasyon_id"],
                "kupon_id": rows[0]["kupon_id"],
                "indirim_tutari": rows[0]["indirim_tutari"],
                "minimum_sepet_tutari": rows[0]["minimum_sepet_tutari"],
                "para_birimi": rows[0]["para_birimi"],
                "gecerlilik_baslangici": f"{day.isoformat()}T00:00:00+03:00",
                "gecerlilik_bitisi": f"{(day + timedelta(days=1)).isoformat()}T00:00:00+03:00",
            }],
        }

        # Hatalı skor eşleşmesi reddedilir
        with self.assertRaises(ModelUnavailable):
            score_batch(DSN, batch, scorer=lambda sessions: {
                "model_kosu_id": RUN,
                "skor_zamani": datetime.now(timezone.utc).isoformat(),
                "tahminler": [{
                    "oturum_id": "yanlis-oturum",
                    "kaynak_musteri_id": source_user,
                    "kaynak_kupon_id": "344",
                    "kaynak_toplama_sirasi": 100,
                    "skor": 0.5,
                }],
            })

        # Geçerli sabit DMBGN yeniden puanlaması kaydedilir ve teklif akışına bağlanır
        rescored = score_batch(DSN, batch, scorer=lambda sessions: {
            "model_kosu_id": RUN,
            "skor_zamani": datetime.now(timezone.utc).isoformat(),
            "tahminler": [{
                "oturum_id": valid_session,
                "kaynak_musteri_id": source_user,
                "kaynak_kupon_id": "344",
                "kaynak_toplama_sirasi": 100,
                "skor": 0.734,
            }],
        })
        self.assertEqual(rescored["sonuc"]["aday_skorlari"][0]["tur"], "sabit_dmbgn")
        self.assertAlmostEqual(rescored["sonuc"]["aday_skorlari"][0]["skor"], 0.734)

        offer = handle(dict(islem="ilk", parti_id=rescored["parti"]["parti_id"],
                            musteri_id=customer, urun_id="demo-urun-001", secilen_adaylar=True), DSN)
        self.assertEqual(offer["durum"], "teklif")
        self.assertEqual(offer["teklif"]["kaynak_oturum_id"], valid_session)

        # Kabul edildikten sonra aynı kupon artık uygun listede görünmez
        accepted = handle(dict(islem="kabul", teklif_id=offer["teklif"]["teklif_id"], secilen_adaylar=True), DSN)
        self.assertEqual(accepted["durum"], "kabul_edildi")
        self.assertEqual(eligible_coupons(DSN, customer, "demo-urun-001"), [])
        with self.assertRaises(ModelOfferError):
            score_batch(DSN, dict(batch, parti_id="rescore-" + uuid4().hex[:12]), scorer=lambda s: {})
