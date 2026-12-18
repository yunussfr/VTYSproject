"""Sabit arşiv oturumları için CPU üzerinde gerçek DMBGN yeniden puanlama servisi."""
import hashlib
import json
import math
import os
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


RUN = "bebfb57bfab2da18"
ROOT = Path(os.environ.get("VTYS_DMBGN_ROOT", "/model-data"))
NOTEBOOK = Path(__file__).resolve().parents[1] / "notebooks/kupon_kullanim_skoru.ipynb"
HASHES = {
    "dmbgn_best.pt": "b3b5aa99eacff7552f20c98f88c200c6808075c70ca309eb447915067fbcaed7",
    "uvg.pt": "692ff7fa19900c5e4fb3cc26cdd94a03bd9ccc7632186a28f5ced7f8be8a6ea5",
    "uvg_latest.pt": "a56207a4ba7f53ebdd68927b1cdce5c87a04cf332dc4d4b100e0d4c122c3bf10",
    "uvg_history_embeddings.pt": "f0735764f732ae5dee02749f57b61639b6e76298dea447cce42a4098e1e6c2ed",
    "metrikler.json": "0a9b867f04dc6293fca9030134c4210facec22ffbca39151e4c10b180e1c7399",
    "on_isleme.json": "425073ded24f638b43e8436566cfe03730c66dd9016f07bc37ed9b7c7ae80044",
}


class ReplayModel:
    def __init__(self):
        run_dir = ROOT / "dmbgn_runs" / RUN
        for name, expected in HASHES.items():
            with (run_dir / name).open("rb") as source:
                if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                    raise ValueError("Model dosyası özeti uyuşmuyor: " + name)
        os.environ["VTYS_SCORE_DIR"] = str(ROOT)
        os.environ["VTYS_DMBGN_REPLAY_RUN"] = RUN
        os.environ.pop("VTYS_DMBGN_SMOKE", None)
        notebook = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
        cells = {cell["id"]: cell for cell in notebook["cells"] if cell["cell_type"] == "code"}
        namespace = {"__name__": "vtys_model_runtime"}
        for cell_id in ("kurulum", "kaynak", "bolumler", "graf", "gnn", "dmbgn"):
            exec(compile("".join(cells[cell_id]["source"]), f"{NOTEBOOK}#{cell_id}", "exec"), namespace)
        reference = json.loads((run_dir / "on_isleme.json").read_text(encoding="utf-8"))
        if any(namespace[key] != reference[key] for key in ("session_ids", "vocabularies")):
            raise ValueError("Model ön işleme sözlükleri arşivle uyuşmuyor.")
        import numpy as np
        for key in ("center", "scale"):
            if not np.allclose(namespace[key].sort_index().to_numpy(),
                               [reference[key][name] for name in sorted(reference[key])], rtol=0, atol=1e-9):
                raise ValueError("Model ön işleme katsayıları arşivle uyuşmuyor.")
        self.ns = namespace
        self.lock = threading.Lock()
        self.index = {}
        for split, frame, tensor in (("train", namespace["train"], namespace["x_train"]),
                                     ("validation", namespace["validation"], namespace["x_val"]),
                                     ("test", namespace["test"], namespace["x_test"])):
            for index, row in enumerate(frame.itertuples(index=False)):
                self.index[str(row.session_id)] = (split, tensor, index, str(row.user_id),
                                                   str(row.promotion_id), int(row.voucher_collect_time))

    def score(self, sessions):
        import numpy as np
        import torch
        if not isinstance(sessions, list) or not 1 <= len(sessions) <= 100 or any(
                not isinstance(item, str) or item not in self.index for item in sessions) or len(set(sessions)) != len(sessions):
            raise ValueError("Kaynak oturum seçimi geçersiz.")
        graph_map, encoded = self.ns["graphs"], self.ns["session_ids"]
        if any(not any(key.startswith("b_") for key in graph_map.get(encoded[item], {})) for item in sessions):
            raise ValueError("Teklif öncesi davranış grafı eksik.")
        batch = torch.stack([self.index[item][1][self.index[item][2]] for item in sessions])
        with self.lock:
            raw = self.ns["predict_model"](batch)
        cal = self.ns["recorded"]["calibration"]
        clipped = np.clip(raw.astype(np.float64), 1e-7, 1 - 1e-7)
        values = 1 / (1 + np.exp(-(cal["slope"] * np.log(clipped / (1 - clipped)) + cal["intercept"]))) if cal["applied"] else raw
        if not all(math.isfinite(float(value)) and 0 <= value <= 1 for value in values):
            raise ValueError("Model sonlu bir olasılık üretmedi.")
        produced = datetime.now(timezone.utc).isoformat()
        return {"model_kosu_id": RUN, "skor_zamani": produced, "tahminler": [
            {"oturum_id": item, "kaynak_musteri_id": self.index[item][3], "kaynak_kupon_id": self.index[item][4],
             "kaynak_toplama_sirasi": self.index[item][5], "veri_bolumu": self.index[item][0], "skor": float(score)}
            for item, score in zip(sessions, values)]}


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, status=200):
        body = json.dumps(data, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/durum":
            return self.reply({"hazir": True, "model": RUN})
        self.send_error(404)

    def do_POST(self):
        if self.path != "/tahmin":
            return self.send_error(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16000 or self.headers.get_content_type() != "application/json":
                raise ValueError("Geçersiz istek.")
            request = json.loads(self.rfile.read(size))
            if not isinstance(request, dict) or set(request) != {"oturumlar"}:
                raise ValueError("Geçersiz istek.")
            return self.reply(MODEL.score(request["oturumlar"]))
        except (ValueError, KeyError, TypeError):
            return self.reply({"mesaj": "Model girdisi doğrulanamadı."}, 400)

    def log_request(self, code="-", size="-"):
        pass


if __name__ == "__main__":
    MODEL = ReplayModel()
    print("DMBGN yeniden puanlama servisi hazır", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8040), Handler).serve_forever()
