import json
import unittest
from unittest.mock import Mock

from autokdd.queries import query, trace


class LogTests(unittest.TestCase):
    def test_metadata_only(self):
        conn = Mock()
        conn.execute.return_value.rowcount = 3
        with self.assertLogs("autokdd.sql", level="INFO") as records, trace():
            query(conn, "aday_sec", "SELECT hidden", ("private",))
            conn.execute.side_effect = ValueError("sensitive")
            with self.assertRaises(ValueError):
                query(conn, "skor_aktar", "INSERT hidden", ("private",))
        a, b = [json.loads(r.getMessage()) for r in records.records]
        self.assertEqual(a["istek_id"], b["istek_id"])
        self.assertEqual((a["satir"], a["hata"], b["satir"], b["hata"]), (3, False, 0, True))
        self.assertEqual(set(a), {"istek_id", "sorgu", "satir", "sure_ms", "hata"})
        self.assertNotRegex(str(records.output), "hidden|private|sensitive")
