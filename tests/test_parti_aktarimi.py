import os
import unittest

import psycopg

from autokdd.demo import process
from autokdd.elle import read, validate
from autokdd.teklif import archive_options, handle

DSN = os.environ.get("VTYS_TEST_DSN")


class ContractTests(unittest.TestCase):
    def test_finite_score(self):
        batch = read("examples/ornek_parti/gecerli.json")
        batch["satirlar"][0]["skor_bilgisi"]["skor"] = float("nan")
        self.assertEqual(validate(batch)["durum"], "hatali")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class ImportTests(unittest.TestCase):
    def test_archive(self):
        batch = read("examples/dmbgn_demo_parti.json")
        batch["parti_id"] = "test-y03"
        # Synthetic test value only. No archived prediction is distributed.
        batch["satirlar"][0]["skor_bilgisi"] = dict(
            skor=0.25, tur="hazir_dmbgn", skor_hedefi="voucher_redeemed_if_collected",
            skor_kaynagi="test", kosu_id="test-model", skor_zamani=batch["olusturma_zamani"],
            kaynak_toplama_sirasi=123)
        batch["satirlar"][1]["skor_bilgisi"] = dict(batch["satirlar"][0]["skor_bilgisi"], skor=0.35)
        result = process([batch], DSN)[0]
        self.assertEqual(result.get("aktarilan"), 2, result)
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT kaynak_oturum_id, skor, kaynak_toplama_sirasi FROM vtysp.parti_satirlari
                JOIN vtysp.skorlar USING (parti_id,satir_anahtari)
                WHERE parti_id='test-y03' AND satir_anahtari='c1-344'
            """).fetchone(), ("9990_344", 0.25, 123))
        options = archive_options(DSN)
        self.assertEqual(options["parti"]["parti_id"], "test-y03")
        self.assertEqual(options["kosu_id"], result["kosu_id"])
        self.assertEqual([row["kupon_id"] for row in options["adaylar"]], ["demo-kupon-319", "demo-kupon-344"])
        offer = handle(dict(islem="ilk", parti_id="test-y03", musteri_id="demo-musteri-001",
                            urun_id="demo-urun-001"), DSN)["teklif"]
        self.assertEqual(offer["kupon_id"], options["adaylar"][0]["kupon_id"])
        batch["satirlar"][0]["dmbgn_esleme"]["kaynak_oturum_id"] = "invalid"
        self.assertEqual(validate(batch)["durum"], "hatali")

    def test_error_persisted(self):
        batch = read("examples/ornek_parti/hatali.json")
        result = process([batch], DSN)[0]
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT k.durum,k.aktarilan,h.satir_anahtari,h.kod,
                       (SELECT count(*) FROM vtysp.parti_satirlari r WHERE r.parti_id=k.parti_id)
                FROM vtysp.autokdd_kosulari k JOIN vtysp.hatalar h USING(kosu_id)
                WHERE k.kosu_id=%s
            """, (result["kosu_id"],)).fetchone(), ("hatali",0,"b","urun_kombinasyon_eslesmiyor",0))

    def test_catalog_rollback(self):
        batch = read("examples/ornek_parti/gecerli.json")
        batch["parti_id"] = "y03-rollback"
        for row in batch["satirlar"]:
            row["musteri_id"] = "y03-rollback"
        with psycopg.connect(DSN, autocommit=True) as conn:
            conn.execute("UPDATE vtysp.kuponlar SET atanabilir=false WHERE kupon_id='kupon-b02-b'")
            try:
                result = process([batch], DSN)[0]
                self.assertEqual(result["hatalar"][0]["satir_anahtari"], "b")
                for table in ("parti_satirlari", "skorlar"):
                    self.assertEqual(conn.execute(
                        f"SELECT count(*) FROM vtysp.{table} WHERE parti_id='y03-rollback'").fetchone()[0], 0)
                self.assertIsNone(conn.execute(
                    "SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id='y03-rollback'").fetchone())
            finally:
                conn.execute("UPDATE vtysp.kuponlar SET atanabilir=true WHERE kupon_id='kupon-b02-b'")
