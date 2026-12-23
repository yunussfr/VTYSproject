import os
import unittest

import psycopg

from autokdd.demo import BatchConflict, process
from autokdd.elle import read
from autokdd.uretici import generate

DSN = os.environ.get("VTYS_TEST_DSN")


class GeneratorTests(unittest.TestCase):
    def test_reproducible(self):
        self.assertEqual(generate(42), generate(42))
        self.assertNotEqual(generate(42)[1]["satirlar"], generate(43)[1]["satirlar"])

    def test_limits(self):
        for value in (True, None, "1", -1, 1.2, 2147483648):
            with self.assertRaises(ValueError):
                generate(value)

    def test_scenarios(self):
        for seed in (0, 42, 2147483647):
            history, current = generate(seed)
            self.assertEqual(len({r["musteri_id"] for b in (history, current)
                                  for r in b["satirlar"]}), 1)
            self.assertEqual(len(history["satirlar"]), 2)
            self.assertTrue(all(r["gecerlilik_bitisi"] < current["teklif_kesimi"]
                                for r in history["satirlar"]))
            self.assertEqual(len({r["minimum_sepet_tutari"] for r in current["satirlar"]}), 3)
            self.assertEqual([r["durum"] for r in process([history, current])],
                             ["dogrulandi", "dogrulandi"])

    def test_reject_source_area(self):
        batches = generate(42)
        batches[0]["veri_alani"] = "kaynak"
        self.assertEqual(process(batches)[0]["durum"], "hatali")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN ile boş test kataloğu gerekli")
class DemoImportTests(unittest.TestCase):
    def test_import(self):
        batches = generate(42) + [read("examples/ornek_parti/gecerli.json")]
        self.assertEqual([r["aktarilan"] for r in process(batches, DSN)], [2, 3, 5])
        self.assertEqual([r["aktarilan"] for r in process(batches, DSN)], [0, 0, 0])
        batches[1]["satirlar"][0]["skor_bilgisi"]["skor"] = 0
        with self.assertRaises(BatchConflict):
            process([generate(45)[0], batches[1]], DSN)
        part_ids = [batch["parti_id"] for batch in batches]
        with psycopg.connect(DSN) as conn:
            for table in ("parti_satirlari", "skorlar"):
                self.assertEqual(conn.execute(f"SELECT count(*) FROM vtysp.{table} WHERE parti_id=ANY(%s)",
                                              (part_ids,)).fetchone()[0], 10)
            self.assertEqual(conn.execute("""
                SELECT count(*) FROM information_schema.tables
                WHERE table_schema = 'kaynak' AND table_name IN ('parti_satirlari', 'skorlar')
            """).fetchone()[0], 0)
            self.assertEqual(conn.execute("""
                SELECT count(*) FROM vtysp.veri_partileri
                WHERE tohum=42 AND uretici_surumu='b04-v1'
            """).fetchone()[0], 2)
            self.assertEqual(conn.execute("""
                SELECT count(*) FILTER (WHERE durum='basarili'),
                       count(*) FILTER (WHERE hata_ozeti='parti_icerigi_degisti')
                FROM vtysp.autokdd_kosulari WHERE parti_id=ANY(%s)
            """, (part_ids,)).fetchone(), (6, 1))
            self.assertIsNone(conn.execute("SELECT 1 FROM vtysp.veri_partileri WHERE tohum=45").fetchone())
