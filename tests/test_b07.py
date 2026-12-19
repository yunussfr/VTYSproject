"""B07 acceptance checks against independent PostgreSQL sessions."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from time import monotonic, sleep

import psycopg
from psycopg.rows import dict_row

from autokdd.demo import process
from autokdd.teklif import OfferError, handle, stored
from autokdd.uretici import generate

DSN = os.environ.get("VTYS_TEST_DSN")


def prepare(name, rewarded, dsn=None):
    batch = generate(1)[1]
    batch["parti_id"] = "b07-" + name
    for row in batch["satirlar"]:
        row["musteri_id"] = batch["parti_id"]
    if dsn:
        process([batch], dsn)
    request = dict(islem="ilk", parti_id=batch["parti_id"], parti=batch,
                   musteri_id=batch["parti_id"], urun_id="b02-urun")
    offer = handle(request, dsn)["teklif"]
    if rewarded:
        offer = handle(dict(islem="yeni", teklif_id=offer["teklif_id"]), dsn)["teklif"]
    return dict(islem="kabul", teklif_id=offer["teklif_id"])


class PreviewTests(unittest.TestCase):
    def test_retry(self):
        request = prepare("preview", True)
        result = handle(request)
        self.assertEqual(result["durum"], "kabul_edildi")
        self.assertEqual(handle(request), result)
        self.assertFalse(result["gecmis"][-1]["atandi"])
        with self.assertRaises(OfferError):
            handle(dict(request, islem="ret"))


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class AcceptanceTests(unittest.TestCase):
    def check_state(self, request, expected):
        with psycopg.connect(DSN) as conn:
            actual = conn.execute("""
                SELECT t.karar, t.karar_zamani IS NOT NULL,
                       (SELECT count(*) FROM vtysp.atamalar a WHERE a.teklif_id=t.teklif_id),
                       (SELECT count(*) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id),
                       (SELECT sum(puan) FROM vtysp.oduller o WHERE o.teklif_id=t.teklif_id)
                FROM vtysp.teklifler t WHERE t.teklif_id=%s
            """, (request["teklif_id"],)).fetchone()
        self.assertEqual(actual, expected)

    def test_concurrent_and_repeated_acceptance(self):
        for rewarded in (True, False):
            with self.subTest(rewarded=rewarded):
                request = prepare("puan" if rewarded else "standart", rewarded, DSN)
                expected = ("kabul", True, 1, int(rewarded), 10 if rewarded else None)
                with (psycopg.connect(DSN, row_factory=dict_row) as first,
                      psycopg.connect(DSN, row_factory=dict_row) as second,
                      ThreadPoolExecutor(max_workers=1) as pool):

                    def retry():
                        with second.transaction():
                            second.execute("SET LOCAL lock_timeout = '8s'")
                            stored(second, "kabul", request)

                    with first.transaction():
                        stored(first, "kabul", request)
                        task = pool.submit(retry)
                        # Do not commit until PostgreSQL confirms a real lock wait.
                        deadline = monotonic() + 4
                        while True:
                            blockers = first.execute("SELECT pg_blocking_pids(%s) AS pids",
                                                     (second.info.backend_pid,)).fetchone()["pids"]
                            if first.info.backend_pid in blockers:
                                break
                            if task.done() or monotonic() >= deadline:
                                self.fail("İkinci oturum ilk işlemin kilidini beklemedi")
                            sleep(0.01)
                        self.check_state(request, (None, False, 0, 0, None))
                    task.result(timeout=10)
                self.check_state(request, expected)
                result = handle(request, DSN)
                self.assertEqual(result["durum"], "kabul_edildi")
                self.assertEqual(result, handle(request, DSN))
                self.check_state(request, expected)

    def test_failed_reward_rolls_back(self):
        request = prepare("rollback", True, DSN)
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            with self.assertRaises(psycopg.errors.CheckViolation) as raised:
                with conn.transaction():
                    # The test-only constraint rolls back along with the failed write.
                    conn.execute("""ALTER TABLE vtysp.oduller ADD CONSTRAINT b07_test_hatasi
                                    CHECK (false) NOT VALID""")
                    stored(conn, "kabul", request)
            self.assertEqual(raised.exception.diag.constraint_name, "b07_test_hatasi")
        self.check_state(request, (None, False, 0, 0, None))
        handle(request, DSN)
        self.check_state(request, ("kabul", True, 1, 1, 10))
