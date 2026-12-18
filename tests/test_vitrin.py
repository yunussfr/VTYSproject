import os
import unittest

from autokdd.demo import process
from autokdd.teklif import handle
from autokdd.uretici import generate
from autokdd.vitrin import StorefrontEventError, customer_events, record_event


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class StorefrontEventTests(unittest.TestCase):
    def test_events_follow_the_offer_and_stay_with_its_customer(self):
        batches = generate(1)
        process(batches, DSN)
        batch = batches[1]
        customer = batch["satirlar"][0]["musteri_id"]
        record_event(DSN, dict(musteri_id=customer, urun_id="b02-urun", olay_turu="urun_goruntuleme"))
        offer = handle(dict(islem="ilk", parti_id=batch["parti_id"], musteri_id=customer,
                            urun_id="b02-urun"), DSN)["teklif"]
        record_event(DSN, dict(musteri_id=customer, olay_turu="kupon_gosterildi", teklif_id=offer["teklif_id"]))

        events = customer_events(DSN, customer)
        self.assertEqual([e["olay_turu"] for e in events[:2]], ["kupon_gosterildi", "urun_goruntuleme"])
        self.assertEqual((events[0]["teklif_id"], events[0]["kupon_id"]), (offer["teklif_id"], offer["kupon_id"]))

        with self.assertRaises(StorefrontEventError):
            record_event(DSN, dict(musteri_id="baska-musteri", olay_turu="kupon_reddedildi",
                                   teklif_id=offer["teklif_id"]))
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
        save_customer_profile(DSN, {
            "sozlesme_surumu": 1, "musteri_id": customer, "ad_soyad": "Vitrin Müşterisi",
            "cinsiyet": "0", "yas_seviyesi": 3, "alisveris_seviyesi": 5,
        }, kapsam="musteri")
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="sepete_ekle"))
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="siparis_ver", siparis_tutari=120))
        record_event(DSN, dict(musteri_id=customer, urun_id="dmbgn-urun-0", olay_turu="siparis_ver", siparis_tutari=300))

        profile = customer_profile(DSN, customer)
        self.assertEqual(profile["alisveris_sikligi"], 2)
        self.assertAlmostEqual(profile["toplam_siparis"], 420.0)
        self.assertAlmostEqual(profile["ortalama_sepet"], 210.0)
        self.assertAlmostEqual(profile["en_dusuk_siparis"], 120.0)
        self.assertAlmostEqual(profile["en_yuksek_siparis"], 300.0)
        self.assertEqual(profile["istatistik"]["vitrin_davranis_sayisi"], 3)

        readiness = live_input_readiness(DSN, customer, "dmbgn-urun-0")
        self.assertTrue(readiness["canli_girdi_hazir"])
        self.assertEqual(readiness["eksik_alanlar"], [])
        self.assertEqual(readiness["vitrin_davranis_sayisi"], 3)
        self.assertEqual([b["tur"] for b in readiness["girdi_ozeti"]["davranislar"]], ["sepet", "siparis", "siparis"])
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["cinsiyet"], "0")
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["yas_seviyesi"], "3.0")
        self.assertEqual(readiness["girdi_ozeti"]["profil"]["alisveris_seviyesi"], "5.0")
