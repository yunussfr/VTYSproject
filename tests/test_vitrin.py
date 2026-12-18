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
