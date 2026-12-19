import hashlib
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from autokdd import dmbgn_teklif
from model_worker import __main__ as model_worker_main

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts"))
import dmbgn_kur  # noqa: E402


class ModelStatusTimeoutTests(unittest.TestCase):
    def test_slow_dns_or_hang_is_capped_by_timeout(self):
        release = threading.Event()

        def blocking_urlopen(_url, timeout=None):
            release.wait(timeout=3.0)
            raise OSError("slow dns finished")

        with mock.patch.object(dmbgn_teklif, "urlopen", side_effect=blocking_urlopen):
            started = time.monotonic()
            status = dmbgn_teklif.model_status(None, timeout=0.2)
            elapsed = time.monotonic() - started
        release.set()
        self.assertFalse(status["model_servisi_hazir"])
        self.assertLess(elapsed, 0.7)

    def test_env_timeout_is_respected(self):
        with mock.patch.dict(os.environ, {"VTYS_DMBGN_STATUS_TIMEOUT": "0.35"}):
            self.assertAlmostEqual(dmbgn_teklif._status_timeout(), 0.35)
        with mock.patch.dict(os.environ, {"VTYS_DMBGN_STATUS_TIMEOUT": "invalid"}):
            self.assertAlmostEqual(dmbgn_teklif._status_timeout(), 1.0)

    def test_ready_response_returns_true(self):
        payload = json.dumps({"hazir": True, "model": dmbgn_teklif.RUN}).encode("utf-8")

        class FakeResponse(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with mock.patch.object(dmbgn_teklif, "urlopen", return_value=FakeResponse(payload)):
            status = dmbgn_teklif.model_status(None, timeout=0.5)
        self.assertTrue(status["model_servisi_hazir"])
        self.assertEqual(status["model_kosu_id"], dmbgn_teklif.RUN)


class DmbgnSetupAndReadOnlyTests(unittest.TestCase):
    def test_notebook_skips_mkdir_in_replay_mode(self):
        notebook = json.loads((ROOT / "notebooks" / "kupon_kullanim_skoru.ipynb").read_text(encoding="utf-8"))
        cells = {c["id"]: "".join(c["source"]) for c in notebook["cells"] if c["cell_type"] == "code"}
        self.assertIn("if not REPLAY_RUN:\n    root.mkdir(parents=True, exist_ok=True)", cells["kurulum"])
        self.assertIn("if not REPLAY_RUN:\n    source_cache.mkdir(parents=True, exist_ok=True)", cells["kaynak"])

    def test_model_worker_reports_missing_source_files_cleanly(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(FileNotFoundError) as ctx:
                model_worker_main.verify_artifacts(Path(tmp))
        message = str(ctx.exception)
        self.assertIn("DMBGN.py", message)
        self.assertIn("VoucherGraphNet.py", message)
        self.assertIn("util.py", message)
        self.assertIn("scripts/dmbgn_kur.py", message)

    def test_verify_run_files_reports_missing_drive_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(FileNotFoundError) as ctx:
                dmbgn_kur.verify_run_files(Path(tmp))
        message = str(ctx.exception)
        self.assertIn("dmbgn_best.pt", message)
        self.assertIn(dmbgn_kur.DRIVE_URL, message)

    def test_ensure_upstream_files_requests_data_and_all_three_sources(self):
        calls = []

        def fake_fetch(path, url, expected):
            calls.append((path.name, url, expected))
            return True

        with tempfile.TemporaryDirectory() as tmp:
            downloaded = dmbgn_kur.ensure_upstream_files(Path(tmp), fetcher=fake_fetch)
        self.assertEqual(len(downloaded), 4)
        self.assertEqual(
            [name for name, _, _ in calls],
            ["kdd_data.pkl.zip", "DMBGN.py", "VoucherGraphNet.py", "util.py"],
        )
        for name, url, _ in calls:
            self.assertIn(dmbgn_kur.SOURCE_REV, url)
            self.assertTrue(url.endswith(name))

    def test_download_verified_skips_valid_and_rejects_bad_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "ornek.txt"
            content = b"dogrulanmis-icerik"
            digest = hashlib.sha256(content).hexdigest()
            target.write_bytes(content)

            # Zaten mevcut ve geçerli dosya indirilmeden atlanır
            self.assertFalse(dmbgn_kur.download_verified(target, "https://example.invalid/x", digest))

            # Özet uyuşmazsa ValueError fırlatır
            with self.assertRaises(ValueError):
                dmbgn_kur.download_verified(target, "https://example.invalid/x", "0" * 64)


if __name__ == "__main__":
    unittest.main()
