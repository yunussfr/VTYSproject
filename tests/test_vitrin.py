from decimal import Decimal
import os
import unittest

import psycopg

from autokdd.demo import process
from autokdd.teklif import handle
from autokdd.uretici import generate
from autokdd.vitrin import (
    StorefrontEventError,
    customer_cart,
    customer_events,
    customer_orders,
    record_event,
    remove_cart_item,
)


DSN = os.environ.get("VTYS_TEST_DSN")


def _unit_price(product_id):
    with psycopg.connect(DSN) as conn:
        row = conn.execute("SELECT birim_fiyat FROM vtysp.urunler WHERE urun_id=%s", (product_id,)).fetchone()
    return Decimal(row[0]).quantize(Decimal("0.01"))


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class StorefrontEventTests(unittest.TestCase):
    def test_persistent_cart_is_customer_specific_and_order_uses_db_price(self):
        from uuid import uuid4

        customer = "sepet-" + uuid4().hex[:10]
        other = "sepet-" + uuid4().hex[:10]
        product = "b02-urun"
        expected_price = _unit_price(product)
        for who in (customer, customer, other):
            record_event(DSN, dict(musteri_id=who, urun_id=product, olay_turu="sepete_ekle"))
        self.assertEqual(customer_cart(DSN, customer)[0]["adet"], 2)
        self.assertIn("kategori_adi", customer_cart(DSN, customer)[0])  # kategori kuponu sepette eşleşebilsin
        # İstemci 0.01 gönderse bile sunucu DB birim_fiyat * adet kullanır!
        res = record_event(
            DSN,
            dict(musteri_id=customer, urun_id=product, olay_turu="siparis_ver", siparis_tutari=0.01, adet=1),
        )
        self.assertEqual(res["siparis_tutari"], str(expected_price))
        self.assertEqual(customer_cart(DSN, customer)[0]["adet"], 1)
        self.assertEqual(customer_cart(DSN, other)[0]["adet"], 1)
        orders = customer_orders(DSN, customer)
        self.assertEqual([(o["urun_id"], o["siparis_tutari"]) for o in orders["siparisler"]], [(product, str(expected_price))])
        self.assertEqual(customer_orders(DSN, other)["siparisler"], [])
        # Adet verilince o kadar azalır, son adette ürün sepetten çıkar.
        record_event(DSN, dict(musteri_id=customer, urun_id=product, olay_turu="sepete_ekle"))
        self.assertFalse(remove_cart_item(DSN, customer, product, 1)["silindi"])
        self.assertEqual(customer_cart(DSN, customer)[0]["adet"], 1)
        self.assertTrue(remove_cart_item(DSN, customer, product, 1)["silindi"])
        self.assertEqual(customer_cart(DSN, customer), [])
        record_event(DSN, dict(musteri_id=customer, urun_id=product, olay_turu="sepete_ekle"))
        self.assertTrue(remove_cart_item(DSN, customer, product)["silindi"])
        self.assertEqual(customer_cart(DSN, customer), [])
        self.assertEqual(customer_cart(DSN, other)[0]["adet"], 1)

    def test_events_follow_the_offer_and_stay_with_its_customer(self):
        batches = generate(1)
        process(batches, DSN)
        batch = batches[1]
        customer = batch["satirlar"][0]["musteri_id"]
        record_event(DSN, dict(musteri_id=customer, urun_id="b02-urun", olay_turu="urun_goruntuleme"))
        offer = handle(
            dict(islem="ilk", parti_id=batch["parti_id"], musteri_id=customer, urun_id="b02-urun"), DSN
        )["teklif"]
        record_event(DSN, dict(musteri_id=customer, olay_turu="kupon_gosterildi", teklif_id=offer["teklif_id"]))

        events = customer_events(DSN, customer)
        self.assertEqual([e["olay_turu"] for e in events[:2]], ["kupon_gosterildi", "urun_goruntuleme"])
        self.assertEqual((events[0]["teklif_id"], events[0]["kupon_id"]), (offer["teklif_id"], offer["kupon_id"]))

        with self.assertRaises(StorefrontEventError):
            record_event(
                DSN,
                dict(musteri_id="baska-musteri", olay_turu="kupon_reddedildi", teklif_id=offer["teklif_id"]),
            )
        with self.assertRaises(StorefrontEventError):
            record_event(DSN, dict(musteri_id=customer, urun_id="olmayan-urun", olay_turu="urun_goruntuleme"))
        with self.assertRaises(StorefrontEventError):
            record_event(DSN, dict(musteri_id=customer, olay_turu="kupon_kabul_edildi"))
        self.assertEqual(customer_events(DSN, "baska-musteri"), [])

    def test_cart_and_order_events_update_dmbgn_aligned_order_stats(self):
        from autokdd.musteri import customer_profile, save_customer_profile
        from autokdd.dmbgn_teklif import live_input_readiness
        from uuid import uuid4

        customer = "vitrin-dav-" + uuid4().hex[:8]
        unit = _unit_price("dmbgn-urun-0")
        first_amt = (unit * 1).quantize(Decimal("0.01"))
        second_amt = (unit * 3).quantize(Decimal("0.01"))
        total_amt = first_amt + second_amt
        avg_amt = (total_amt / 2).quantize(Decimal("0.01"))

        save_customer_profile(
            DSN,
            {
                "sozlesme_surumu": 1,
                "musteri_id": customer,
                "ad_soyad": "Vitrin Müşterisi",
                "cinsiyet": "0",
                "yas_seviyesi": 3,
                "alisveris_seviyesi": 5,
            },
            kapsam="musteri",
        )
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="sepete_ekle"))
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="siparis_ver", adet=1))
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="siparis_ver", adet=3))

        profile = customer_profile(DSN, customer)
        self.assertEqual(profile["alisveris_sikligi"], 2)
        self.assertAlmostEqual(profile["toplam_siparis"], float(total_amt), places=2)
        self.assertAlmostEqual(profile["ortalama_sepet"], float(avg_amt), places=2)
        self.assertAlmostEqual(profile["en_dusuk_siparis"], float(first_amt), places=2)
        self.assertAlmostEqual(profile["en_yuksek_siparis"], float(second_amt), places=2)
        self.assertEqual(profile["istatistik"]["vitrin_davranis_sayisi"], 3)

        readiness = live_input_readiness(DSN, customer, "dmbgn-urun-0")
        self.assertTrue(readiness["canli_girdi_hazir"])
        self.assertEqual(readiness["eksik_alanlar"], [])
        self.assertEqual(readiness["vitrin_davranis_sayisi"], 3)
        self.assertEqual([b["tur"] for b in readiness["girdi_ozeti"]["davranislar"]], ["sepet", "siparis", "siparis"])
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["cinsiyet"], "0")
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["yas_seviyesi"], "3.0")
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["alisveris_seviyesi"], "5.0")
