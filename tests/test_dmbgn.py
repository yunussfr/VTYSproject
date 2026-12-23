import os
import unittest

import psycopg

from autokdd.dmbgn import import_archive
from autokdd.demo import process
from autokdd.elle import read
from autokdd.teklif import archive_options, customer_page, handle


DSN = os.environ.get("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class DmbgnArchiveTests(unittest.TestCase):
    def test_import_and_customer_selection(self):
        users = [str(number) for number in range(98900000, 98900023)]
        user = users[0]
        archive = dict(run="0123456789abcdef", source="DMBGN/test", scored_at="2026-12-13T12:00:00Z",
                       users=[*users, "9990"], scores=[
                           ["old", user, "344", "C1", "70", "799", 10, ".99"],
                           ["new", user, "344", "C1", "70", "799", 11, ".7"],
                           ["other", user, "319", "C1", "200", "1999", 12, ".8"],
                           ["different", user, "436", "C1", "70", "799", 13, ".95"],
                       ])
        with psycopg.connect(DSN) as conn:
            result = import_archive(conn, archive)
            self.assertEqual((result["yeni_musteri"], result["yeni_skor"]), (23, 4))
            repeated = import_archive(conn, archive)
            self.assertEqual((repeated["yeni_musteri"], repeated["yeni_skor"]), (0, 0))
            self.assertEqual(conn.execute("""
                SELECT musteri_id FROM vtysp.kullanicilar WHERE kaynak='dmbgn' AND kaynak_kullanici_id='9990'
            """).fetchone(), ("demo-musteri-001",))
            self.assertEqual(conn.execute("""
                SELECT count(*) FROM vtysp.urun_kombinasyonlari
                WHERE urun_id='demo-urun-001' AND esleme_kaynagi='dmbgn_demo'
            """).fetchone(), (87,))
            ordered = [row[0] for row in conn.execute("""
                SELECT musteri_id FROM vtysp.kullanicilar WHERE musteri_id > 'dmbgn-988' ORDER BY musteri_id
            """)]
        first = customer_page(DSN, "dmbgn-988")
        second = customer_page(DSN, first["sonraki"])
        self.assertEqual(first["musteriler"], ordered[:20])
        self.assertEqual(second["musteriler"], ordered[20:])
        self.assertIsNone(second["sonraki"])
        self.assertEqual(customer_page(DSN, "", "98900022")["musteriler"], ["dmbgn-98900022"])
        self.assertEqual(customer_page(DSN, "", "9990")["musteriler"], ["demo-musteri-001"])
        self.assertIsNone(archive_options(DSN, f"dmbgn-{users[1]}"))
        options = archive_options(DSN, f"dmbgn-{user}")
        self.assertEqual([(row["kupon_id"], row["kaynak_oturum_id"], row["kaynak_toplama_sirasi"])
                          for row in options["adaylar"]], [
                              ("demo-kupon-319", "other", 12), ("demo-kupon-344", "new", 11),
                          ])
        offer = handle(dict(islem="ilk", parti_id=options["parti"]["parti_id"], musteri_id=f"dmbgn-{user}",
                            urun_id="demo-urun-001"), DSN)["teklif"]
        self.assertEqual(offer["kupon_id"], "demo-kupon-319")

    def test_selected_catalog_coupons_use_customer_scores_and_continue(self):
        user = "98900800"
        archive = dict(run="0123456789abcdef", source="DMBGN/test", scored_at="2026-12-13T12:00:00Z",
                       users=[user], scores=[
                           ["highest-but-not-selected", user, "319", "C1", "200", "1999", 12, ".89"],
                           ["selected-highest", user, "344", "C1", "70", "799", 11, ".7"],
                           ["selected-second", user, "165", "C0", "500", "4999", 13, ".3"],
                       ])
        with psycopg.connect(DSN) as conn:
            import_archive(conn, archive)

        batch = read("examples/ornek_parti/gecerli.json")
        batch["parti_id"] = "test-selected-dmbgn-coupons"
        template = batch["satirlar"][0]
        customer = f"dmbgn-{user}"
        product = "demo-urun-001"
        first_row = dict(template, satir_anahtari="first", musteri_id=customer, urun_id=product,
                         kampanya_id="demo-c1", kombinasyon_id="demo-c1-70-799", kupon_id="demo-kupon-344",
                         indirim_tutari="70.00", minimum_sepet_tutari="799.00", para_birimi="XTS")
        second_row = dict(first_row, satir_anahtari="second", kampanya_id="demo-c0",
                          kombinasyon_id="demo-c0-500-4999", kupon_id="demo-kupon-165",
                          indirim_tutari="500.00", minimum_sepet_tutari="4999.00")
        unscored_row = dict(second_row, satir_anahtari="unscored", kombinasyon_id="demo-c0-5-50",
                            kupon_id="demo-kupon-205", indirim_tutari="5.00", minimum_sepet_tutari="50.00")
        del second_row["skor_bilgisi"], unscored_row["skor_bilgisi"]
        batch["satirlar"] = [first_row, second_row, unscored_row]
        result, = process([batch], DSN)
        self.assertTrue(result["kaydedildi"], result)
        self.assertEqual([(row["skor"], row["tur"]) for row in result["aday_skorlari"]],
                         [(0.7, "hazir_dmbgn"), (0.3, "hazir_dmbgn"), (None, None)])

        start = dict(islem="ilk", secilen_adaylar=True, parti_id=batch["parti_id"],
                     musteri_id=customer, urun_id=product)
        first = handle(start, DSN)["teklif"]
        self.assertEqual(first["kupon_id"], "demo-kupon-344")
        self.assertEqual(first["kaynak_oturum_id"], "selected-highest")
        self.assertEqual(handle(start, DSN)["teklif"]["teklif_id"], first["teklif_id"])
        accepted = handle(dict(islem="kabul", secilen_adaylar=True, teklif_id=first["teklif_id"]), DSN)
        self.assertEqual(accepted["durum"], "kabul_edildi")
        self.assertTrue(accepted["sonraki_teklif_var"])
        second = handle(start, DSN)["teklif"]
        self.assertEqual(second["kupon_id"], "demo-kupon-165")
        rejected = handle(dict(islem="ret", secilen_adaylar=True, teklif_id=second["teklif_id"]), DSN)
        self.assertFalse(rejected["sonraki_teklif_var"])
        self.assertEqual(handle(start, DSN)["durum"], "aday_yok")
