import os
import unittest
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from autokdd.dmbgn_kaynak import ARCHIVE_ID
from autokdd.dmbgn_teklif import (
    ISTANBUL,
    ModelOfferError,
    ModelUnavailable,
    RUN,
    eligible_coupons,
    preview_candidate_scores,
    preview_cluster_scores,
    score_batch,
)
from autokdd.kapsamli_kupon import create_scoped_coupons
from autokdd.katalog import products
from autokdd.kume_teklif import cluster_scores
from autokdd.musteri import customer_predictions, storefront_offer_source
from autokdd.puan import inbox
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
            "sadece_tahmin": True,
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
        predictions = customer_predictions(DSN, customer)
        saved = predictions["tahmin_kosulari"][0]
        self.assertEqual(saved["parti"]["parti_id"], batch["parti_id"])
        self.assertAlmostEqual(saved["adaylar"][0]["skor"], 0.734)
        self.assertTrue(saved["adaylar"][0]["tanimlanabilir"])
        self.assertTrue(saved["sadece_tahmin"])
        self.assertEqual(inbox(DSN, customer, "demo-urun-001")["kuponlar"], [])
        self.assertIsNone(storefront_offer_source(DSN, customer, "demo-urun-001")["parti"])
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            cluster = conn.execute("SELECT vtysp.musteri_kumesi(%s) AS id", (customer,)).fetchone()["id"]
            before_score = cluster_scores(conn, cluster, now, "demo-urun-001", ["demo-kupon-344"])
            after_score = cluster_scores(conn, cluster, datetime.now(timezone.utc), "demo-urun-001", ["demo-kupon-344"])
        self.assertEqual(after_score[0]["kisi_sayisi"], (before_score[0]["kisi_sayisi"] if before_score else 0) + 1)

        offer = handle(dict(islem="ilk", parti_id=rescored["parti"]["parti_id"],
                            musteri_id=customer, urun_id="demo-urun-001", secilen_adaylar=True), DSN)
        self.assertEqual(offer["durum"], "teklif")
        self.assertEqual(offer["teklif"]["kaynak_oturum_id"], valid_session)

        # Kabul edildikten sonra aynı kupon artık uygun listede görünmez
        accepted = handle(dict(islem="kabul", teklif_id=offer["teklif"]["teklif_id"], secilen_adaylar=True), DSN)
        self.assertEqual(accepted["durum"], "kabul_edildi")
        self.assertEqual(eligible_coupons(DSN, customer, "demo-urun-001"), [])
        saved_after_accept = customer_predictions(DSN, customer)["tahmin_kosulari"][0]["adaylar"][0]
        self.assertFalse(saved_after_accept["tanimlanabilir"])
        with self.assertRaises(ModelOfferError):
            score_batch(DSN, dict(batch, parti_id="rescore-" + uuid4().hex[:12]), scorer=lambda s: {})

    def test_preview_candidate_scores_without_assigning(self):
        customer = "preview-" + uuid4().hex[:8]
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s)", (customer,))
            row = conn.execute("""
                SELECT uc.urun_id, q.kupon_id
                FROM vtysp.urun_kombinasyonlari uc
                JOIN vtysp.urunler u USING (urun_id)
                JOIN vtysp.kuponlar q USING (kombinasyon_id)
                JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                WHERE u.kaynak = 'dmbgn' AND u.kaynak_urun_id ~ '^[0-9]+$'
                  AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                LIMIT 1
            """).fetchone()
        self.assertIsNotNone(row)
        captured = []

        def fake_predict(payload):
            captured.append(payload)
            offers = payload["vitrin"]["kuponlar"]
            return {
                "model_kosu_id": RUN,
                "skor_zamani": datetime.now(timezone.utc).isoformat(),
                "tahminler": [{"kupon_id": o["kupon_id"], "skor": 0.02} for o in offers],
            }

        res = preview_candidate_scores(DSN, customer, [row], predictor=fake_predict)
        self.assertEqual(len(captured), 1)
        self.assertEqual(len(res["tahminler"]), 1)
        self.assertAlmostEqual(res["tahminler"][0]["skor"], 0.40)
        self.assertEqual(res["tahminler"][0]["kaynak"], "urun_senaryosu")
        self.assertEqual(inbox(DSN, customer, row["urun_id"])["kuponlar"], [])

        capped = preview_candidate_scores(
            DSN,
            customer,
            [row],
            predictor=lambda payload: {
                "model_kosu_id": RUN,
                "skor_zamani": datetime.now(timezone.utc).isoformat(),
                "tahminler": [{"kupon_id": payload["vitrin"]["kuponlar"][0]["kupon_id"], "skor": 0.08}],
            },
        )
        self.assertAlmostEqual(capped["tahminler"][0]["skor"], 0.90)

    def test_cluster_category_preview_and_explicit_publish(self):
        coupon = "kupon-b02-a"
        category = "Tahmin testi " + uuid4().hex[:8]
        customer = "cluster-preview-" + uuid4().hex[:8]
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s)", (customer,))
            conn.execute("""
                INSERT INTO vtysp.musteri_uzay_koordinatlari (musteri_id, x, y, z, uniqueness_score, cluster_id)
                VALUES (%s, 0, 0, 0, 0.5, 2)
            """, (customer,))
            product = conn.execute("""
                SELECT urun_id, kaynak_urun_id
                FROM vtysp.urunler
                WHERE kaynak = 'dmbgn' AND kaynak_urun_id ~ '^[0-9]+$'
                ORDER BY urun_id LIMIT 1
            """).fetchone()
            self.assertIsNotNone(product)
            conn.execute("UPDATE vtysp.urunler SET kategori_adi = %s WHERE urun_id = %s",
                         (category, product["urun_id"]))
            linked = conn.execute("""
                SELECT 1 FROM vtysp.urun_kombinasyonlari uc
                JOIN vtysp.kuponlar q USING (kombinasyon_id)
                WHERE uc.urun_id = %s AND q.kupon_id = %s
            """, (product["urun_id"], coupon)).fetchone()
            self.assertIsNone(linked)
            rules_before = conn.execute("SELECT count(*) AS n FROM vtysp.kapsamli_kuponlar").fetchone()["n"]

        def predict(payload):
            snapshot = payload["vitrin"]
            self.assertEqual(snapshot["davranislar"][-1]["urun_kaynak_id"], int(product["kaynak_urun_id"]))
            self.assertEqual([item["kupon_id"] for item in snapshot["kuponlar"]], [coupon])
            return {"tahminler": [{"skor": 0.03}]}

        result = preview_cluster_scores(DSN, 2, [{"kupon_id": coupon}], predictor=predict,
                                        sample_size=1, category=category)
        self.assertEqual(result["ornek_urun"]["urun_id"], product["urun_id"])
        self.assertEqual(result["orneklenen_kisi_sayisi"], 1)
        score, = result["tahminler"]
        self.assertEqual(score["kupon_id"], coupon)
        self.assertIsNone(score["urun_id"])
        self.assertAlmostEqual(score["skor"], 0.60)
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            self.assertEqual(conn.execute("SELECT count(*) AS n FROM vtysp.kapsamli_kuponlar").fetchone()["n"], rules_before)

        now = datetime.now(timezone.utc)
        published = create_scoped_coupons(DSN, {
            "hedef_turu": "kume", "kume": 2, "urun_kapsami": "kategori", "kategori_adi": category,
            "kuponlar": [{"kupon_id": score["kupon_id"],
                          "gecerlilik_baslangici": (now - timedelta(minutes=1)).isoformat(),
                          "gecerlilik_bitisi": (now + timedelta(days=1)).isoformat()}],
        })
        rule, = published["kurallar"]
        self.assertIsNone(rule["urun_id"])
        self.assertEqual(rule["kategori_adi"], category)
        self.assertIn(rule["kural_id"], [item.get("kural_id") for item in inbox(DSN, customer, product["urun_id"])["kuponlar"]])
