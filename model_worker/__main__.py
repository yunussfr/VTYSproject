"""Arşiv ve vitrin davranışlarını aynı DMBGN ağırlıklarıyla puanlar."""
import hashlib
import json
import math
import os
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace


RUN = "bebfb57bfab2da18"
SOURCE_REV = "0ffe9f3001240389333d729ef50cb230f72cdc50"
ROOT = Path(os.environ.get("VTYS_DMBGN_ROOT", "/model-data"))
NOTEBOOK = Path(__file__).resolve().parents[1] / "notebooks/kupon_kullanim_skoru.ipynb"
DATA_HASH = "664496193144557f9260bf68caf3ebf8fe712c4c1800addfc2d1542cb600ba82"
SOURCE_HASHES = {
    "DMBGN.py": "0f59985302e74ec4b3a1bd3c571cdcd5c64ffb024342e43cc2d6faeb3c16bbb5",
    "VoucherGraphNet.py": "c025f1b15df627be91e5be5c23d1f965f73601e5c50d5b39103bdde9a29d4b33",
    "util.py": "080326352e53d0e81983d98722f67e4efd97844a6c986da29095b50f58eba56a",
}
HASHES = {
    "dmbgn_best.pt": "b3b5aa99eacff7552f20c98f88c200c6808075c70ca309eb447915067fbcaed7",
    "uvg.pt": "692ff7fa19900c5e4fb3cc26cdd94a03bd9ccc7632186a28f5ced7f8be8a6ea5",
    "uvg_latest.pt": "a56207a4ba7f53ebdd68927b1cdce5c87a04cf332dc4d4b100e0d4c122c3bf10",
    "uvg_history_embeddings.pt": "f0735764f732ae5dee02749f57b61639b6e76298dea447cce42a4098e1e6c2ed",
    "metrikler.json": "0a9b867f04dc6293fca9030134c4210facec22ffbca39151e4c10b180e1c7399",
    "on_isleme.json": "425073ded24f638b43e8436566cfe03730c66dd9016f07bc37ed9b7c7ae80044",
    "test_skorlari.csv": "13e3f27c50230632fc1020f8be003698ea7b56f26ed8667ad10c2b90cc0a255d",
}


def verify_artifacts(root=ROOT):
    """Salt okunur model dizinindeki veri, kaynak ve ağırlık dosyalarını doğrular."""
    root = Path(root)
    expected_files = [
        ("kdd_data.pkl.zip", DATA_HASH),
        *[(f"source/{SOURCE_REV}/{name}", digest) for name, digest in SOURCE_HASHES.items()],
        *[(f"dmbgn_runs/{RUN}/{name}", digest) for name, digest in HASHES.items()],
    ]
    missing = [rel for rel, _ in expected_files if not (root / rel).is_file()]
    if missing:
        raise FileNotFoundError(
            "Eksik DMBGN dosyaları: "
            + ", ".join(missing)
            + ". Kurulum için proje kökünde 'python scripts/dmbgn_kur.py' çalıştırın."
        )
    for rel, expected in expected_files:
        with (root / rel).open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                raise ValueError("Model dosyası özeti uyuşmuyor: " + rel)


class ReplayModel:
    def __init__(self):
        verify_artifacts(ROOT)
        run_dir = ROOT / "dmbgn_runs" / RUN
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
        # Yeni graflar için arşiv kimliklerinin dışında geçici yer ayır.
        import torch
        self.offset = len(namespace["session_ids"]) + 1
        embeddings = namespace["model"].embedding_dict
        for field in ("session_id", "hist_sid"):
            weight = embeddings[field].weight.detach()
            embeddings[field] = torch.nn.Embedding.from_pretrained(
                torch.cat([weight, weight.new_zeros((106, weight.shape[1]))]))
        self.lock = threading.Lock()
        self.index = {}
        for split, frame, tensor in (("train", namespace["train"], namespace["x_train"]),
                                     ("validation", namespace["validation"], namespace["x_val"]),
                                     ("test", namespace["test"], namespace["x_test"])):
            for index, row in enumerate(frame.itertuples(index=False)):
                self.index[str(row.session_id)] = (split, tensor, index, str(row.user_id),
                                                   str(row.promotion_id), int(row.voucher_collect_time))

    def score_live(self, data):
        import numpy as np
        ns = self.ns
        vocab = ns["vocabularies"]
        offers, profile = data["kuponlar"], data["profil"]
        if not 1 <= len(offers) <= 100 or len(data["gecmis"]) > ns["SEQUENCE"]:
            raise ValueError
        graphs = {}

        def graph(sid, offer, events):
            if not 1 <= len(events) <= 20:
                raise ValueError
            anchor = np.array([int(offer["kaynak_kupon_id"]), sid, offer["minimum_sepet"], offer["indirim"]], dtype=np.int64)
            views = {}
            for kind, key in (("sepet", "b_atc"), ("siparis", "b_ord")):
                nodes = [[e[k] for k in ("urun_kaynak_id", "kategori_id", "marka_id", "fiyat_seviyesi")]
                         for e in events if e["tur"] == kind][-10:]
                if nodes:
                    x, edges = ns["build_graph"](anchor, np.asarray(nodes, dtype=np.int64), True)
                    views[key] = SimpleNamespace(x=x, edge_index=edges)
            if not views:
                raise ValueError
            graphs[sid] = views

        history = []
        for i, old in enumerate(data["gecmis"]):
            sid = self.offset + 100 + i
            graph(sid, old, old["davranislar"])
            history.append((old["kampanya_id"], sid, vocab["promotion_id"].get(old["kaynak_kupon_id"], 0)))
        cases = []
        for i, offer in enumerate(offers):
            sid = self.offset + i
            graph(sid, offer, data["davranislar"])
            pid = vocab["promotion_id"].get(offer["kaynak_kupon_id"], 0)
            case = dict(promotion_id=pid, sid=pid, session_id=sid)
            for field, name in zip(ns["PROFILE"], ("cinsiyet", "yas_seviyesi", "alisveris_seviyesi")):
                # Eğitimdeki bilinmeyen kategori indeksi. Eksik demografiyi tahmin etme.
                case[field] = 0 if profile[name] is None else vocab[field].get(profile[name], 0)
            dense = [offer["minimum_sepet"], offer["indirim"]] + [
                profile[k] for k in ("siparis_sayisi", "toplam_tutar", "indirimli_siparis_sayisi",
                                      "en_yuksek_siparis", "ortalama_siparis", "en_dusuk_siparis")]
            for field, value in zip(ns["DENSE"], dense, strict=True):
                if not math.isfinite(value) or value < 0:
                    raise ValueError
                case[field] = (value - ns["center"][field]) / ns["scale"][field]
            past = [(s, p) for campaign, s, p in history if campaign != offer["kampanya_id"]]
            case["keys_length"] = len(past)
            padded = past + [(0, 0)] * (ns["SEQUENCE"] - len(past))
            case["hist_sid"], case["hist_promotion_id"] = zip(*padded)
            cases.append(case)
        batch = ns["packed"]({key: np.asarray([c[key] for c in cases], dtype=np.float32) for key in cases[0]})
        with self.lock:
            ns["graphs"].update(graphs)
            try:
                raw = ns["predict_model"](batch)
            finally:
                for sid in graphs:
                    ns["graphs"].pop(sid, None)
        return {"model_kosu_id": RUN, "skor_zamani": datetime.now(timezone.utc).isoformat(),
                "tahminler": [{"kupon_id": o["kupon_id"], "skor": float(v)}
                              for o, v in zip(offers, self.calibrate(raw), strict=True)]}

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
        values = self.calibrate(raw)
        produced = datetime.now(timezone.utc).isoformat()
        return {"model_kosu_id": RUN, "skor_zamani": produced, "tahminler": [
            {"oturum_id": item, "kaynak_musteri_id": self.index[item][3], "kaynak_kupon_id": self.index[item][4],
             "kaynak_toplama_sirasi": self.index[item][5], "veri_bolumu": self.index[item][0], "skor": float(score)}
            for item, score in zip(sessions, values)]}

    def calibrate(self, raw):
        import numpy as np
        cal = self.ns["recorded"]["calibration"]
        clipped = np.clip(raw.astype(np.float64), 1e-7, 1 - 1e-7)
        values = 1 / (1 + np.exp(-(cal["slope"] * np.log(clipped / (1 - clipped)) + cal["intercept"]))) if cal["applied"] else raw
        if not all(math.isfinite(float(value)) and 0 <= value <= 1 for value in values):
            raise ValueError("Model sonlu bir olasılık üretmedi.")
        return values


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
            if not 0 < size <= 256000 or self.headers.get_content_type() != "application/json":
                raise ValueError("Geçersiz istek.")
            request = json.loads(self.rfile.read(size))
            if isinstance(request, dict) and set(request) == {"vitrin"}:
                return self.reply(MODEL.score_live(request["vitrin"]))
            if not isinstance(request, dict) or set(request) != {"oturumlar"}:
                raise ValueError("Geçersiz istek.")
            return self.reply(MODEL.score(request["oturumlar"]))
        except (ValueError, KeyError, TypeError, OverflowError):
            return self.reply({"mesaj": "Model girdisi doğrulanamadı."}, 400)

    def log_request(self, code="-", size="-"):
        pass


if __name__ == "__main__":
    MODEL = ReplayModel()
    print("DMBGN yeniden puanlama servisi hazır", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8040), Handler).serve_forever()
