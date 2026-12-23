import json
import os
import subprocess
import sys
import unittest

import psycopg

from autokdd.demo import process
from autokdd.uretici import generate

DSN = os.getenv("VTYS_TEST_DSN")


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class CLITests(unittest.TestCase):
    def cli(self, *args, code=0):
        run = subprocess.run([sys.executable, "-m", "autokdd", *args],
                             env=dict(os.environ, VTYS_DEMO_DSN=DSN),
                             capture_output=True, text=True, timeout=15)
        self.assertEqual(run.returncode, code, run.stderr)
        return json.loads(run.stdout)

    def test_replay(self):
        batch = generate(714)[1]
        original = process([batch], DSN)[0]
        retry = self.cli("--parti", batch["parti_id"])
        self.assertNotEqual(original["kosu_id"], retry["kosu_id"])
        self.assertEqual((original["aktarilan"], retry["aktarilan"]), (3, 0))
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("""
                SELECT count(*), sum(aktarilan), bool_and(bitis >= baslangic)
                FROM vtysp.autokdd_kosulari WHERE parti_id=%s
            """, (batch["parti_id"],)).fetchone(), (2, 3, True))

    def test_file(self):
        result = self.cli("--dosya", "examples/ornek_parti/hatali.json", code=1)
        self.assertEqual(result["hatalar"][0]["satir_anahtari"], "b")
        self.assertEqual(self.cli("--parti", result["parti_id"], code=1)["aktarilan"], 0)
