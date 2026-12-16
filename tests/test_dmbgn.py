import os
import unittest

import psycopg

from autokdd.dmbgn import import_archive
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
                SELECT musteri_id FROM demo.kullanicilar WHERE kaynak='dmbgn' AND kaynak_kullanici_id='9990'
            """).fetchone(), ("demo-musteri-001",))
            self.assertEqual(conn.execute("""
                SELECT count(*) FROM demo.urun_kombinasyonlari
                WHERE urun_id='demo-urun-001' AND esleme_kaynagi='dmbgn_demo'
            """).fetchone(), (87,))
            ordered = [row[0] for row in conn.execute("""
                SELECT musteri_id FROM demo.kullanicilar WHERE musteri_id > 'dmbgn-988' ORDER BY musteri_id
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
