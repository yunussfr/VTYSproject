import os
import unittest

import psycopg

from autokdd.dmbgn import import_archive
from autokdd.kume_teklif import accepted_cluster_offers, cluster_offer, cluster_predictions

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
            # Önceki testlerin aynı kupona skorladığı müşteriler (koordinatsız olanlar varsayılan
            # olarak küme 2'dedir) kişi sayısını bozmasın: onları küme 0'a taşı.
            conn.execute("""INSERT INTO vtysp.musteri_uzay_koordinatlari
                (musteri_id,x,y,z,uniqueness_score,cluster_id)
                SELECT DISTINCT musteri_id,0,0,0,0.5,0 FROM vtysp.parti_satirlari
                WHERE kupon_id='demo-kupon-344'
                  AND musteri_id NOT IN ('dmbgn-98977801','dmbgn-98977802')
                ON CONFLICT (musteri_id) DO UPDATE SET cluster_id=0""")
            conn.execute("""INSERT INTO vtysp.musteri_uzay_koordinatlari
                (musteri_id,x,y,z,uniqueness_score,cluster_id)
                SELECT musteri_id,0,0,0,0.5,2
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
        record = next(row for row in cluster_predictions(DSN, 2)["teklifler"] if row["teklif_id"] == offer_id)
        self.assertIsNone(record["karar"])
        decision = dict(islem="kabul", teklif_id=offer_id)
        self.assertTrue(cluster_offer(DSN, decision)["kaydedildi"])
        self.assertEqual(cluster_offer(DSN, decision)["karar"], "kabul")
        accepted = next(row for row in accepted_cluster_offers(DSN) if row["teklif_id"] == offer_id)
        self.assertEqual(accepted["kupon_id"], "demo-kupon-344")
        self.assertEqual(accepted["skorlanan_kisi_sayisi"], 2)
        record = next(row for row in cluster_predictions(DSN, 2)["teklifler"] if row["teklif_id"] == offer_id)
        self.assertEqual(record["karar"], "kabul")
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(decision, islem="ret"))
        with psycopg.connect(DSN) as conn:
            row = conn.execute("SELECT karar, karar_zamani IS NOT NULL, skorlanan_kisi_sayisi FROM vtysp.kume_teklifleri WHERE teklif_id=%s", (offer_id,)).fetchone()
            self.assertEqual(row, ("kabul", True, 2))
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(request, kuponlar=[coupon("demo-kupon-344"), coupon("demo-kupon-344")]))
        with self.assertRaises(ValueError):
            cluster_offer(DSN, dict(request, teklif_kesimi="2026-12-21T10:00:00+03:00"))

    def test_direct_cluster_coupon_visibility_approve_and_reject(self):
        from datetime import datetime, timedelta, timezone
        from uuid import uuid4
        from autokdd import puan, vitrin

        u_approve = "kume-onay-" + uuid4().hex[:8]
        u_reject = "kume-ret-" + uuid4().hex[:8]
        u_other = "kume-diger-" + uuid4().hex[:8]
        with psycopg.connect(DSN) as conn:
            for cid, cl in ((u_approve, 1), (u_reject, 1), (u_other, 0)):
                conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING", (cid,))
                conn.execute("""
                    INSERT INTO vtysp.musteri_uzay_koordinatlari (musteri_id, x, y, z, uniqueness_score, cluster_id)
                    VALUES (%s, 0, 0, 0, 0.5, %s)
                    ON CONFLICT (musteri_id) DO UPDATE SET cluster_id = EXCLUDED.cluster_id
                """, (cid, cl))
            prod_row = conn.execute("""
                SELECT u.urun_id, q.kupon_id
                FROM vtysp.urunler u
                JOIN vtysp.urun_kombinasyonlari uc USING (urun_id)
                JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                JOIN vtysp.kuponlar q USING (kombinasyon_id)
                WHERE q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                  AND c.kampanya_id NOT LIKE 'puan-%%'
                  AND NOT EXISTS (
                      SELECT 1 FROM vtysp.kume_teklifleri kt
                      WHERE kt.cluster_id=1 AND kt.urun_id=u.urun_id AND kt.kupon_id=q.kupon_id
                        AND kt.karar='kabul' AND kt.gecerlilik_bitisi > now()
                  )
                LIMIT 1
            """).fetchone()
        self.assertIsNotNone(prod_row)
        urun_id, kupon_id = prod_row
        now = datetime.now(timezone.utc).replace(microsecond=0)
        defined = cluster_offer(DSN, dict(
            islem="tanimla", kume=1, urun=urun_id,
            teklif_kesimi=now.isoformat(),
            kuponlar=[dict(
                kupon_id=kupon_id,
                gecerlilik_baslangici=(now - timedelta(hours=1)).isoformat(),
                gecerlilik_bitisi=(now + timedelta(days=3)).isoformat(),
            )],
        ))
        self.assertEqual(defined["tanimlanan"], 1)
        kt_id = defined["teklifler"][0]["teklif_id"]
        try:
            # Küme 1 üyeleri görür; küme 0 üyesi görmez
            inbox_approve = puan.inbox(DSN, u_approve, urun_id)
            inbox_reject = puan.inbox(DSN, u_reject, urun_id)
            inbox_other = puan.inbox(DSN, u_other, urun_id)
            self.assertTrue(any(r.get("kume_teklif_id") == kt_id for r in inbox_approve["kuponlar"]))
            self.assertTrue(any(r.get("kume_teklif_id") == kt_id for r in inbox_reject["kuponlar"]))
            self.assertFalse(any(r.get("kume_teklif_id") == kt_id for r in inbox_other["kuponlar"]))

            # Onaylayan kullanıcı için teklif/atama oluşur ve siparişte kullanılabilir
            approved = puan.decide(DSN, {"islem": "kabul", "musteri_id": u_approve, "urun_id": urun_id, "kume_teklif_id": kt_id}, store=True)
            self.assertTrue(approved["teklif_id"])
            self.assertFalse(any(r.get("kume_teklif_id") == kt_id for r in puan.inbox(DSN, u_approve, urun_id)["kuponlar"]))
            with psycopg.connect(DSN) as conn:
                unit_p, min_sp = conn.execute("""
                    SELECT u.birim_fiyat, k.minimum_sepet_tutari
                    FROM vtysp.urunler u, vtysp.kuponlar q
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    WHERE u.urun_id=%s AND q.kupon_id=%s
                """, (urun_id, kupon_id)).fetchone()
            import math
            needed_qty = min(99, max(1, math.ceil(float(min_sp) / float(unit_p))))
            order_res = vitrin.record_event(DSN, {
                "musteri_id": u_approve, "urun_id": urun_id, "olay_turu": "siparis_ver",
                "adet": needed_qty, "teklif_id": approved["teklif_id"], "indirimli": True,
            })
            self.assertTrue(order_res["olay_id"])

            # Reddeden kullanıcı reddeder, atama oluşmaz ve kullanamaz
            rejected = puan.decide(DSN, {"islem": "ret", "musteri_id": u_reject, "urun_id": urun_id, "kume_teklif_id": kt_id}, store=True)
            self.assertEqual(rejected["karar"], "ret")
            self.assertNotIn("teklif_id", rejected)
            self.assertFalse(any(r.get("kume_teklif_id") == kt_id for r in puan.inbox(DSN, u_reject, urun_id)["kuponlar"]))

            # Kabul edilen küme teklifleri özeti 1 onay · 1 ret gösterir
            summary_row = next(r for r in accepted_cluster_offers(DSN) if r["teklif_id"] == kt_id)
            self.assertEqual((summary_row["onaylayan_sayisi"], summary_row["reddeden_sayisi"]), (1, 1))
        finally:
            with psycopg.connect(DSN) as conn:
                conn.execute("DELETE FROM vtysp.kume_teklifleri WHERE teklif_id=%s", (kt_id,))
