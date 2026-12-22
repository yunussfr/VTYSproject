"""Kişisel ve küme yayınlarını tek işlemde, kalıcı test verisi bırakmadan sına."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg.rows import tuple_row

from autokdd import katalog, kume_teklif, puan
from autokdd.elle import FIELDS
from autokdd.teklif import OfferError

DSN = os.getenv("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class CouponScopeTests(unittest.TestCase):
    def setUp(self):
        conn = self.enterContext(psycopg.connect(DSN))
        self.enterContext(conn.transaction(force_rollback=True))
        self.conn = conn

        @contextmanager
        def borrow(dsn, row_factory=None):
            conn.row_factory = row_factory or tuple_row
            try:
                yield conn
            finally:
                conn.row_factory = tuple_row

        for module in (puan, katalog, kume_teklif):
            self.enterContext(patch.object(module, "db_connect", borrow))
        self.customer, self.other, self.product = [f"{prefix}-{uuid4().hex}" for prefix in ("m", "a", "urun")]
        conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s),(%s)", (self.customer, self.other))
        conn.execute("INSERT INTO vtysp.urunler(urun_id,ad) VALUES (%s,'Kapsam testi')", (self.product,))
        self.now = datetime.now(timezone.utc).replace(microsecond=0)
        self.period = dict(gecerlilik_baslangici=(self.now - timedelta(hours=1)).isoformat(),
                           gecerlilik_bitisi=(self.now + timedelta(days=1)).isoformat())

    def choices(self):
        return katalog.coupon_page(DSN, self.product, "", "", self.customer, prepare=True)["kuponlar"]

    def history(self, scope=""):
        return [r for r in kume_teklif.coupon_history(DSN, self.customer, scope)["kayitlar"]
                if r["urun_id"] == self.product]

    def test_personal_cluster_and_replenishment(self):
        first, second = self.choices()
        row = dict({k: first[k] for k in FIELDS}, **self.period, musteri_id=self.customer, satir_anahtari="aday-1")
        request = dict(islem="tanimla", musteri_id=self.customer, urun_id=self.product,
                       parti=dict(satirlar=[row], teklif_kesimi=self.now.isoformat()))
        puan.decide(DSN, request)
        with self.assertRaises(OfferError):
            puan.decide(DSN, request)
        self.assertFalse(kume_teklif.coupon_history(DSN, self.other, "kisi")["kayitlar"])
        group = dict(islem="tanimla", musteri=self.customer, kume=0, urun=self.product,
                     kuponlar=[dict(kupon_id=second["kupon_id"], **self.period)], teklif_kesimi=self.now.isoformat())
        with self.assertRaises(ValueError):
            kume_teklif.cluster_offer(DSN, group)
        group["kume"] = 2
        offer = kume_teklif.cluster_offer(DSN, group)["teklifler"][0]
        with self.assertRaises(ValueError):
            kume_teklif.cluster_offer(DSN, group)
        self.assertEqual(len(self.history()), 2)
        self.assertEqual(len(self.history("kume")), 1)
        self.assertEqual(self.history("kume")[0]["kaynak"], "Üye üzerinden")
        self.assertEqual(len(self.history("kisi")), 1)
        codes = {r["kupon_id"] for r in self.choices()}
        self.assertEqual(len(codes), 2)
        self.assertFalse(codes & {first["kupon_id"], second["kupon_id"]})
        self.assertEqual(codes, {r["kupon_id"] for r in self.choices()})
        puan.decide(DSN, dict(islem="ret", musteri_id=self.customer, urun_id=self.product,
                              skor_id=self.history("kisi")[0]["kayit_id"]))
        puan.decide(DSN, dict(islem="kabul", musteri_id=self.customer, urun_id=self.product,
                              kume_teklif_id=offer["teklif_id"]))
        self.assertEqual([(r["kapsam"], r["karar"]) for r in sorted(self.history(), key=lambda r: r["kapsam"])],
                         [("kisi", "ret"), ("kume", "kabul")])
        self.assertNotIn(second["kupon_id"], {r["kupon_id"] for r in self.choices()})

    def test_budget_and_inactive_campaign(self):
        self.choices()
        self.conn.execute("UPDATE vtysp.kampanyalar SET butce=5 WHERE kampanya_id='genel-sepet'")
        self.assertEqual([r["indirim_tutari"] for r in self.choices()], ["5.00", "5.00"])
        self.conn.execute("UPDATE vtysp.kampanyalar SET aktif=false WHERE kampanya_id='genel-sepet'")
        self.assertEqual(self.choices(), [])

    def test_connected_coupon_reaches_only_strongest_neighbour(self):
        self.assertIsNone(kume_teklif.coupon_history(DSN, self.customer)["baglanti"])
        incoming, outgoing, tied = self.other, f"z-{uuid4().hex}", f"n-{uuid4().hex}"
        for customer in (outgoing, tied):
            self.conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s)", (customer,))
        # Aynı ağırlıktaki iki bağdan kimliği küçük olan kazanır. Her iki yön de taranır.
        for customer, weight in [(incoming, "0.95"), (tied, "0.95"), (outgoing, "0.80")]:
            source, target = sorted([self.customer, customer])
            self.conn.execute("""
                INSERT INTO vtysp.musteri_korelasyon_baglari(kaynak_musteri_id, hedef_musteri_id, weight)
                VALUES (%s,%s,%s)
            """, (source, target, weight))
        neighbour = kume_teklif.coupon_history(DSN, self.customer)["baglanti"]
        self.assertEqual((neighbour["musteri_id"], neighbour["agirlik"]), (incoming, 0.95))

        first, second = self.choices()

        def send(recipient):
            rows = [dict({k: item[k] for k in FIELDS}, **self.period, musteri_id=recipient,
                         satir_anahtari=f"aday-{i}") for i, item in enumerate((first, second), 1)]
            return puan.decide(DSN, dict(islem="tanimla", musteri_id=recipient, urun_id=self.product,
                                       baglanti_musteri_id=self.customer,
                                       parti=dict(satirlar=rows, teklif_kesimi=self.now.isoformat())))

        with self.assertRaises(OfferError):
            send(outgoing)
        publication = send(incoming)
        self.assertEqual(self.conn.execute(
            "SELECT baglanti_musteri_id FROM vtysp.puan_teklifleri WHERE parti_id=%s",
            (publication["parti_id"],),
        ).fetchone(), (self.customer,))
        delivered = puan.inbox(DSN, incoming, self.product)["kuponlar"]
        self.assertEqual({r["kupon_id"] for r in delivered}, {first["kupon_id"], second["kupon_id"]})
        for customer in (self.customer, outgoing, tied):
            self.assertFalse(puan.inbox(DSN, customer, self.product)["kuponlar"])
        self.assertEqual({r["kaynak"] for r in kume_teklif.coupon_history(DSN, incoming, "kisi")["kayitlar"]},
                         {"Bağlantı üzerinden"})

        puan.decide(DSN, dict(islem="kabul", musteri_id=incoming, urun_id=self.product,
                              skor_id=delivered[0]["skor_id"]), store=True)
        self.assertEqual(len(puan.inbox(DSN, incoming, self.product)["kuponlar"]), 1)
