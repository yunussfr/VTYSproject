import os
import unittest

import psycopg

from autokdd.dmbgn import import_archive
from autokdd.kume_teklif import accepted_cluster_offers, cluster_offer

DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class ClusterOfferTests(unittest.TestCase):
    def test_selected_scores_card_and_persistent_decision(self):
        archive = dict(run="0123456789abcdef", source="DMBGN/test", scored_at="2026-12-13T12:00:00Z",
                       users=["98977801", "98977802"], scores=[
                           ["a", "98977801", "344", "C1", "70", "799", 11, ".7"],
                           ["b", "98977802", "344", "C1", "70", "799", 12, ".5"],
                           ["c", "98977801", "165", "C0", "500", "4999", 13, ".9"],
                       ])
        with psycopg.connect(DSN) as conn:
            import_archive(conn, archive)
            conn.execute("""INSERT INTO vtysp.musteri_uzay_koordinatlari
                (musteri_id,x,y,z,uniqueness_score,cluster_id,segment_adi,segment_etiketi)
                SELECT musteri_id,0,0,0,0.5,2,'Standart','Standart Müşteri Kümesi'
                FROM vtysp.kullanicilar WHERE musteri_id IN ('dmbgn-98977801','dmbgn-98977802')
                ON CONFLICT (musteri_id) DO UPDATE SET cluster_id=2""")
        def coupon(key):
            return dict(kupon_id=key, gecerlilik_baslangici="2026-12-18T00:00:00+03:00",
                        gecerlilik_bitisi="2026-12-20T00:00:00+03:00")
        request = dict(islem="olustur", kume=2, urun="demo-urun-001",
                       kuponlar=[coupon("demo-kupon-344")], teklif_kesimi="2026-12-18T10:00:00+03:00")
        result = cluster_offer(DSN, request)
        self.assertEqual([row["kupon_id"] for row in result["adaylar"]], ["demo-kupon-344"])
        self.assertEqual(result["teklif"]["kisi_sayisi"], 2)
        self.assertAlmostEqual(result["teklif"]["skor"], .6)
        offer_id = result["teklif"]["teklif_id"]
        decision = dict(islem="kabul", teklif_id=offer_id)
        self.assertTrue(cluster_offer(DSN, decision)["kaydedildi"])
        self.assertEqual(cluster_offer(DSN, decision)["karar"], "kabul")
        accepted = next(row for row in accepted_cluster_offers(DSN) if row["teklif_id"] == offer_id)
        self.assertEqual(accepted["kupon_id"], "demo-kupon-344")
        self.assertEqual(accepted["skorlanan_kisi_sayisi"], 2)
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(decision, islem="ret"))
        with psycopg.connect(DSN) as conn:
            row = conn.execute("SELECT karar, karar_zamani IS NOT NULL, skorlanan_kisi_sayisi FROM vtysp.kume_teklifleri WHERE teklif_id=%s", (offer_id,)).fetchone()
            self.assertEqual(row, ("kabul", True, 2))
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(request, kuponlar=[coupon("demo-kupon-344"), coupon("demo-kupon-344")]))
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(request, teklif_kesimi="2026-12-21T10:00:00+03:00"))
