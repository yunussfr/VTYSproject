"""Saf Python DMBGN çıkarım (inference) modülü.

Canlıda Jupyter Notebook (.ipynb) exec() etmek ve paylaşılan sözlükleri tek kilit altında
değiştirmek yerine:
  - Önceden eğitilmiş ağırlıkları ve ön işleme katsayılarını doğrudan yükler ve doğrular,
  - Arşiv graflarını salt okunur tutar; canlı istek graflarını iş parçacığına özel (thread-local)
    ChainMap katmanıyla bağlar, böylece küresel mutasyon ve kilit dar boğazı ortadan kalkar.
"""
from collections import ChainMap
from datetime import datetime, timezone
import hashlib
import importlib
import json
import math
import os
from pathlib import Path
import pickle
import shutil
import sys
import tempfile
import threading
from types import SimpleNamespace
from zipfile import ZipFile

RUN = "bebfb57bfab2da18"
SOURCE_REV = "0ffe9f3001240389333d729ef50cb230f72cdc50"
TARGET = "voucher_redeemed_if_collected"
SEED = 42
SEQUENCE = 6
DIM = 16

DENSE = [
    "voucher_min_spend",
    "voucher_discount",
    "user_trd__orders_cnt_hist",
    "user_trd__actual_gmv_usd_hist",
    "user_trd__orders_cnt_platform_discount_hist",
    "user_trd__max_gmv_usd_hist",
    "user_trd__avg_gmv_usd_hist",
    "user_trd__min_gmv_usd_hist",
]
PROFILE = ["user_gender", "user_age_level", "user_purchase_level"]
COLLECT, REDEEM = "voucher_collect_time", "voucher_redeem_time"
ITEM_FEATURES = ["item_id", "item_category_id", "item_brand_id", "item_price_level"]
OFFER_FEATURES = ["promotion_id", "session_id", "voucher_min_spend", "voucher_discount_amount"]
EMBEDDING_INFO = {
    "item_category_id": (6000, 1),
    "item_price_level": (300, 1),
    "promotion_id": (600, DIM),
    "voucher_min_spend": (500, 1),
    "voucher_discount_amount": (500, 1),
}

ROOT = Path(os.environ.get("VTYS_DMBGN_ROOT", "/model-data"))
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


def verify_artifacts(root: Path | str = ROOT) -> None:
    """Salt okunur model dizinindeki veri, kaynak ve ağırlık dosyalarını SHA-256 ile doğrular."""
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


def _fixed_parameter(name: str) -> bool:
    return name.endswith(("emb_dic.atc_emb.weight", "emb_dic.ord_emb.weight")) or name in {
        "embedding_dict.hist_promotion_id.weight",
        "embedding_dict.hist_sid.weight",
        "embedding_dict.session_id.weight",
    }


def _restore_model(net, values) -> None:
    result = net.load_state_dict(values, strict=False)
    expected_missing = {name for name in net.state_dict() if _fixed_parameter(name)}
    if result.unexpected_keys or set(result.missing_keys) != expected_missing:
        raise ValueError("Model ağırlıkları bu mimariyle eşleşmiyor.")


def build_graph(anchor, nodes, before: bool):
    """Ego davranış grafını saf NumPy + PyTorch tensörleriyle üretir."""
    import numpy as np
    import torch

    _, first, index = np.unique(nodes[:, 0], return_index=True, return_inverse=True)
    index = index + 1
    nearest = index[-5:] if before else index[:5]
    coupon = np.zeros_like(nearest)
    sources = np.concatenate([index[:-1], nearest if before else coupon])
    targets = np.concatenate([index[1:], coupon if before else nearest])
    x = torch.from_numpy(np.vstack([anchor, nodes[first]])).unsqueeze(1).long()
    edges = torch.from_numpy(np.stack([sources, targets])).long()
    return x, edges


def _load_upstream_classes(root: Path):
    """Doğrulanmış upstream DMBGN kaynaklarını geçici paketten import eder."""
    source_cache = root / "source" / SOURCE_REV
    runtime_dir = Path(tempfile.mkdtemp(prefix="vtys-dmbgn-"))
    package = runtime_dir / "vtys_upstream"
    package.mkdir()
    (package / "__init__.py").touch()
    for name in SOURCE_HASHES:
        shutil.copyfile(source_cache / name, package / name)
    if str(runtime_dir) not in sys.path:
        sys.path.insert(0, str(runtime_dir))
    importlib.invalidate_caches()
    from vtys_upstream.DMBGN import DMBGN
    from vtys_upstream.VoucherGraphNet import VoucherGraphNet

    return DMBGN, VoucherGraphNet, runtime_dir


class ReplayModel:
    """Saf Python, notebook exec() içermeyen, iş parçacığı güvenli DMBGN çıkarım motoru."""

    def __init__(self, root: Path | str | None = None):
        import numpy as np
        import pandas as pd
        import torch
        from deepctr_torch.inputs import DenseFeat, SparseFeat, VarLenSparseFeat
        from deepctr_torch.models.basemodel import BaseModel
        from sklearn.model_selection import train_test_split
        from torch_geometric.data import Batch, Data
        from torch_geometric.nn import global_max_pool, global_mean_pool
        from torch_geometric.utils import add_self_loops, remove_self_loops

        self.root = Path(root) if root is not None else Path(os.environ.get("VTYS_DMBGN_ROOT", str(ROOT)))
        verify_artifacts(self.root)
        run_dir = self.root / "dmbgn_runs" / RUN

        self.device = "cuda:0" if torch.cuda.is_available() else "cpu"
        if self.device == "cpu":
            torch.set_num_threads(min(torch.get_num_threads(), 4))

        self.recorded = json.loads((run_dir / "metrikler.json").read_text(encoding="utf-8"))
        if (
            self.recorded["mode"],
            self.recorded["run_id"],
            self.recorded["source_revision"],
            self.recorded["target"],
        ) != ("full", RUN, SOURCE_REV, TARGET):
            raise ValueError("Arşivlenen koşunun modu, kimliği, kaynak sürümü veya hedefi uyuşmuyor.")

        DMBGN, VoucherGraphNet, self._runtime_dir = _load_upstream_classes(self.root)

        with ZipFile(self.root / "kdd_data.pkl.zip") as archive, archive.open("kdd_data.pkl") as fh:
            log_df, _session_df, item_df = (pickle.load(fh) for _ in range(3))

        for field in (COLLECT, REDEEM):
            log_df[field] = pd.to_numeric(log_df[field], errors="raise")
        if log_df["session_id"].duplicated().any():
            raise ValueError("Kupon oturumu kimlikleri tekil olmalı.")

        pool = log_df.loc[log_df["dtype"].eq("train")]
        test = log_df.loc[log_df["dtype"].eq("test")]
        train, validation = train_test_split(pool, test_size=0.15, random_state=SEED, stratify=pool["label"])
        train, validation, test = (frame.reset_index(drop=True) for frame in (train, validation, test))
        selected = pd.concat([train, validation, test], ignore_index=True)

        self.session_ids = {sid: idx for idx, sid in enumerate(sorted(selected["session_id"]), 1)}
        self.vocabularies = {
            field: {str(val): idx for idx, val in enumerate(sorted(train[field].dropna().unique()), 1)}
            for field in ["promotion_id", *PROFILE]
        }
        dense_train = train[DENSE].astype(float)
        self.center = dense_train.mean().fillna(0)
        self.scale = dense_train.std().replace(0, 1).fillna(1)

        reference = json.loads((run_dir / "on_isleme.json").read_text(encoding="utf-8"))
        if self.session_ids != reference["session_ids"] or self.vocabularies != reference["vocabularies"]:
            raise ValueError("Model ön işleme sözlükleri arşivle uyuşmuyor.")
        for key, series in (("center", self.center), ("scale", self.scale)):
            if not np.allclose(
                series.sort_index().to_numpy(),
                [reference[key][name] for name in sorted(reference[key])],
                rtol=0,
                atol=1e-9,
            ):
                raise ValueError("Model ön işleme katsayıları arşivle uyuşmuyor.")

        historical = train.loc[train["label"].eq(1)].sort_values([COLLECT, "session_id"])
        histories = {
            user: list(
                zip(
                    group[COLLECT],
                    group[REDEEM],
                    group["session_id"],
                    group["promotion_id"],
                    group["campaign_name"],
                )
            )
            for user, group in historical.groupby("user_id", sort=False)
        }

        def known_history(user, cutoff, campaign):
            valid = (
                (sid, pid)
                for collected, redeemed, sid, pid, old_campaign in histories.get(user, [])
                if collected < cutoff and redeemed < cutoff and old_campaign != campaign
            )
            return list(valid)[-SEQUENCE:]

        def feature_arrays(frame):
            features = {
                field: frame[field].astype(str).map(vocab).fillna(0).to_numpy(dtype=np.float32)
                for field, vocab in self.vocabularies.items()
            }
            features["sid"] = features["promotion_id"]
            features["session_id"] = frame["session_id"].map(self.session_ids).to_numpy(dtype=np.float32)
            features.update(
                {
                    field: values.to_numpy(dtype=np.float32)
                    for field, values in ((frame[DENSE].astype(float).fillna(self.center) - self.center) / self.scale).items()
                }
            )
            features["hist_sid"] = np.zeros((len(frame), SEQUENCE), dtype=np.float32)
            features["hist_promotion_id"] = np.zeros((len(frame), SEQUENCE), dtype=np.float32)
            features["keys_length"] = np.zeros(len(frame), dtype=np.float32)
            for idx, (user, cutoff, campaign) in enumerate(
                zip(frame["user_id"], frame[COLLECT], frame["campaign_name"])
            ):
                hist = known_history(user, cutoff, campaign)
                features["keys_length"][idx] = len(hist)
                for pos, (sid, pid) in enumerate(hist):
                    features["hist_sid"][idx, pos] = self.session_ids[sid]
                    features["hist_promotion_id"][idx, pos] = self.vocabularies["promotion_id"].get(str(pid), 0)
            return features

        graph_tensors = torch.load(run_dir / "uvg.pt", map_location="cpu", weights_only=True)
        # Arşiv grafları başlatma sonrası salt okunurdur; hiçbir istek bunu değiştirmez.
        self.base_graphs = {
            sid: {name: SimpleNamespace(x=x, edge_index=edges) for name, (x, edges) in views.items()}
            for sid, views in graph_tensors.items()
        }

        def build_item_table(field):
            result = np.zeros((int(len(item_df) * 1.2), DIM), dtype=np.float32)
            for item, value in zip(item_df["item_id"], item_df[field]):
                if isinstance(value, str) and value.strip():
                    vector = np.fromstring(value, sep=" ", dtype=np.float32)
                    if vector.size == DIM:
                        result[int(item) % len(result)] = vector
            return torch.from_numpy(result)

        item_tables = {"atc": build_item_table("atc_emb"), "ord": build_item_table("ord_emb")}

        class BatchedVoucherGraphNet(VoucherGraphNet):
            def encode_views(self_gnn, graph_dicts):
                views = []
                for prefix in self_gnn.gprefix:
                    for action in self_gnn.gactions:
                        name = prefix + action
                        present = [(i, g[name]) for i, g in enumerate(graph_dicts) if name in g]
                        block = self_gnn.emb_dic["promotion_id"].weight.new_zeros(
                            (len(graph_dicts), self_gnn.emb_dim * 2)
                        )
                        if present:
                            rows, graphs_here = zip(*present)
                            batch = Batch.from_data_list(
                                [Data(x=view.x.squeeze(1), edge_index=view.edge_index) for view in graphs_here]
                            ).to(self_gnn.device)
                            ids = batch.x
                            coupon_nodes = batch.ptr[:-1]
                            item_mask = torch.ones(len(ids), dtype=torch.bool, device=self_gnn.device)
                            item_mask[coupon_nodes] = False
                            coupon_ids, item_ids = ids[coupon_nodes], ids[item_mask]
                            coupon_values = self_gnn.embed_columns(coupon_ids, OFFER_FEATURES, "promotion_id")
                            item_values = self_gnn.embed_columns(item_ids, ITEM_FEATURES, f"{action}_emb")
                            x = coupon_values.new_zeros((len(ids), coupon_values.shape[1]))
                            x[coupon_nodes], x[item_mask] = coupon_values, item_values
                            edges, _ = remove_self_loops(batch.edge_index)
                            edges, _ = add_self_loops(edges, num_nodes=len(ids))
                            membership = batch.batch
                            pooled = []
                            for conv, pool_layer in zip(self_gnn.convs, self_gnn.pools):
                                x = conv(x, edges).relu()
                                x, edges, _, membership, _, _ = pool_layer(x, edges, batch=membership)
                                pooled.append(
                                    torch.cat(
                                        [
                                            global_max_pool(x, membership, size=len(rows)),
                                            global_mean_pool(x, membership, size=len(rows)),
                                        ],
                                        dim=1,
                                    )
                                )
                            block = block.index_copy(0, torch.tensor(rows, device=self_gnn.device), sum(pooled))
                        views.append(block)
                embeddings = torch.cat(views, dim=1)
                for layer in self_gnn.linears:
                    embeddings = layer(embeddings)
                return embeddings

            def embed_columns(self_gnn, ids, features, first):
                cols = [(0, first), *[(i, f) for i, f in enumerate(features[1:], 1) if f in self_gnn.emb_info]]
                return torch.cat(
                    [
                        self_gnn.emb_dic[name](ids[:, i].remainder(self_gnn.emb_dic[name].num_embeddings))
                        for i, name in cols
                    ],
                    dim=1,
                )

            def encode_cases(self_gnn, sids, pids, graph_map):
                embeddings = self_gnn.encode_views([graph_map.get(int(sid), {}) for sid in sids])
                promotion = self_gnn.emb_dic["promotion_id"](
                    torch.tensor(pids, dtype=torch.long, device=self_gnn.device).remainder(
                        self_gnn.emb_dic["promotion_id"].num_embeddings
                    )
                )
                return embeddings, promotion

        class ThreadSafeDMBGN(DMBGN):
            """Her çağrıda iş parçacığına özel graf haritası ve önbellek kullanır; paylaşılan durum değiştirmez."""

            def __init__(self_m, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self_m._tls = threading.local()

            def get_regularization_loss(self_m):
                return BaseModel.get_regularization_loss(self_m)

            def cache_graphs(self_m, ids, net, prefixes, graph_map, cache):
                cases = {}
                for sid in ids.detach().unique().cpu().tolist():
                    key = (id(net), sid)
                    if key in cache:
                        continue
                    graph = graph_map.get(sid, {})
                    first = next((view for name, view in graph.items() if name.startswith(prefixes)), None)
                    if first is not None:
                        cases[sid] = int(first.x[0, 0, 0])
                if cases:
                    vectors, promotions = net.encode_cases(list(cases), list(cases.values()), graph_map)
                    scores = (vectors * promotions).sum(dim=1).sigmoid()
                    for sid, raw_pid, score, promo, vector in zip(
                        cases, cases.values(), scores, promotions, vectors
                    ):
                        cache[(id(net), sid)] = (
                            score.reshape(1),
                            raw_pid,
                            promo.reshape(1, 1, -1),
                            vector.reshape(1, 1, -1),
                            True,
                        )

            def forward(self_m, inputs, step=0):
                graph_map = getattr(self_m._tls, "graph_map", self_m.hash_sid_uvg_graphs_dic)
                cache = getattr(self_m._tls, "cache", None)
                if cache is None:
                    cache = {}
                if (step % 10) / 10 < 1 - self_m.hist_gnn_dropout:
                    self_m.cache_graphs(
                        self_m.get_column_from_input(inputs, "session_id"),
                        self_m.gnet_before,
                        ("b_",),
                        graph_map,
                        cache,
                    )
                    self_m.cache_graphs(
                        self_m.get_column_from_input(inputs, "hist_sid"),
                        self_m.gnet,
                        ("b_", "a_"),
                        graph_map,
                        cache,
                    )
                self_m._tls.batch_cache = cache
                try:
                    return super().forward(inputs, step)
                finally:
                    self_m._tls.batch_cache = None

            def get_gnn_emb(self_m, session_id, gnet, gprefix=("b_", "a_"), gactions=("atc", "ord")):
                cache = getattr(self_m._tls, "batch_cache", None)
                cached = None if cache is None else cache.get((id(gnet), int(session_id)))
                if cached is not None:
                    return cached
                return super().get_gnn_emb(session_id, gnet, gprefix, gactions)

            def predict_with_graphs(self_m, inputs, extra_graphs=None):
                self_m._tls.graph_map = (
                    ChainMap(extra_graphs, self_m.hash_sid_uvg_graphs_dic)
                    if extra_graphs
                    else self_m.hash_sid_uvg_graphs_dic
                )
                self_m._tls.cache = {}
                try:
                    with torch.inference_mode():
                        scores = [
                            self_m(chunk.to(self_m.device), 0)[0].reshape(-1).cpu().numpy()
                            for chunk in inputs.split(256)
                        ]
                finally:
                    self_m._tls.cache = None
                    self_m._tls.graph_map = self_m.hash_sid_uvg_graphs_dic
                return np.concatenate(scores)

        def make_graph_net(prefixes):
            return BatchedVoucherGraphNet(
                ITEM_FEATURES,
                OFFER_FEATURES,
                EMBEDDING_INFO,
                {name: torch.nn.Embedding.from_pretrained(vals) for name, vals in item_tables.items()},
                gprefix=prefixes,
                device=self.device,
            ).to(self.device)

        torch.manual_seed(SEED)
        gnn = make_graph_net(["b_", "a_"])
        _restore_model(gnn, torch.load(run_dir / "uvg_latest.pt", map_location="cpu", weights_only=True)["model"])

        static = torch.load(run_dir / "uvg_history_embeddings.pt", map_location="cpu", weights_only=True)
        promotion_count = len(self.vocabularies["promotion_id"]) + 1
        columns = [SparseFeat("promotion_id", promotion_count, DIM), SparseFeat("sid", promotion_count, DIM)]
        columns.extend(SparseFeat(field, len(self.vocabularies[field]) + 1, DIM) for field in PROFILE)
        columns.append(SparseFeat("session_id", len(self.session_ids) + 1, 1))
        columns.extend(
            [
                VarLenSparseFeat(SparseFeat("hist_promotion_id", promotion_count, DIM), SEQUENCE),
                VarLenSparseFeat(SparseFeat("hist_sid", len(self.session_ids) + 1, DIM), SEQUENCE),
            ]
        )
        columns.extend(DenseFeat(field, 1) for field in [*DENSE, "keys_length"])

        torch.manual_seed(SEED + 1)
        gnn_before = make_graph_net(["b_", "unknown"])
        gnn_before.load_state_dict(gnn.state_dict())
        model = ThreadSafeDMBGN(
            columns,
            ["promotion_id", "sid"],
            target_emb_dim_aft=0,
            sequence_size=SEQUENCE,
            device=self.device,
            att_activation="prelu",
            att_weight_normalization=False,
            dnn_activation="relu",
            l2_reg_dnn=0.1,
            l2_reg_embedding=0.0001,
            dnn_hidden_units=(128, 64),
            att_hidden_size=(64,),
            init_std=1,
            dnn_dropout=0.5,
            dnn_use_bn=True,
            gnet_tune=True,
            hist_gnn_dropout=0.6,
            gnet=gnn,
            gnet_before=gnn_before,
            hash_sid_uvg_graphs_dic=self.base_graphs,
        )
        model.embedding_dict["session_id"] = torch.nn.Embedding.from_pretrained(
            torch.zeros(len(self.session_ids) + 1, 1)
        )
        model.embedding_dict["hist_promotion_id"] = torch.nn.Embedding.from_pretrained(static["promotions"])
        model.embedding_dict["hist_sid"] = torch.nn.Embedding.from_pretrained(static["sessions"])
        model.to(self.device)
        best = torch.load(run_dir / "dmbgn_best.pt", map_location="cpu", weights_only=True)
        _restore_model(model, best["model"])

        # Canlı isteklerde geçici session_id yuvaları için ağırlık tablosunu sabit sıfırlarla genişlet.
        self.offset = len(self.session_ids) + 1
        for field in ("session_id", "hist_sid"):
            weight = model.embedding_dict[field].weight.detach()
            model.embedding_dict[field] = torch.nn.Embedding.from_pretrained(
                torch.cat([weight, weight.new_zeros((106, weight.shape[1]))])
            )
        model.eval()
        self.model = model

        x_train, x_val, x_test = (self._pack(feature_arrays(frame)) for frame in (train, validation, test))
        self.index = {}
        for split, frame, tensor in (
            ("train", train, x_train),
            ("validation", validation, x_val),
            ("test", test, x_test),
        ):
            for idx, row in enumerate(frame.itertuples(index=False)):
                self.index[str(row.session_id)] = (
                    split,
                    tensor,
                    idx,
                    str(row.user_id),
                    str(row.promotion_id),
                    int(row.voucher_collect_time),
                )

    def _pack(self, features):
        import numpy as np
        import torch

        return torch.from_numpy(np.column_stack([features[name] for name in self.model.feature_index]))

    def score_live(self, data: dict) -> dict:
        import numpy as np

        vocab = self.vocabularies
        offers, profile = data["kuponlar"], data["profil"]
        if not 1 <= len(offers) <= 100 or len(data["gecmis"]) > SEQUENCE:
            raise ValueError("Kupon veya geçmiş uzunluğu sınır dışında.")
        extra_graphs = {}

        def make_graph(sid, offer, events):
            if not 1 <= len(events) <= 20:
                raise ValueError("Davranış sayısı 1 ile 20 arasında olmalı.")
            anchor = np.array(
                [int(offer["kaynak_kupon_id"]), sid, offer["minimum_sepet"], offer["indirim"]],
                dtype=np.int64,
            )
            views = {}
            for kind, key in (("sepet", "b_atc"), ("siparis", "b_ord")):
                nodes = [
                    [e[k] for k in ("urun_kaynak_id", "kategori_id", "marka_id", "fiyat_seviyesi")]
                    for e in events
                    if e["tur"] == kind
                ][-10:]
                if nodes:
                    x, edges = build_graph(anchor, np.asarray(nodes, dtype=np.int64), True)
                    views[key] = SimpleNamespace(x=x, edge_index=edges)
            if not views:
                raise ValueError("Geçerli davranış grafı oluşturulamadı.")
            extra_graphs[sid] = views

        history = []
        for i, old in enumerate(data["gecmis"]):
            sid = self.offset + 100 + i
            make_graph(sid, old, old["davranislar"])
            history.append((old["kampanya_id"], sid, vocab["promotion_id"].get(old["kaynak_kupon_id"], 0)))

        cases = []
        for i, offer in enumerate(offers):
            sid = self.offset + i
            make_graph(sid, offer, data["davranislar"])
            pid = vocab["promotion_id"].get(offer["kaynak_kupon_id"], 0)
            case = dict(promotion_id=pid, sid=pid, session_id=sid)
            for field, name in zip(PROFILE, ("cinsiyet", "yas_seviyesi", "alisveris_seviyesi")):
                case[field] = 0 if profile[name] is None else vocab[field].get(profile[name], 0)
            dense = [offer["minimum_sepet"], offer["indirim"]] + [
                profile[k]
                for k in (
                    "siparis_sayisi",
                    "toplam_tutar",
                    "indirimli_siparis_sayisi",
                    "en_yuksek_siparis",
                    "ortalama_siparis",
                    "en_dusuk_siparis",
                )
            ]
            for field, value in zip(DENSE, dense, strict=True):
                if not math.isfinite(value) or value < 0:
                    raise ValueError("Sayısal profil alanı geçersiz.")
                case[field] = (value - self.center[field]) / self.scale[field]
            past = [(s, p) for campaign, s, p in history if campaign != offer["kampanya_id"]]
            case["keys_length"] = len(past)
            padded = past + [(0, 0)] * (SEQUENCE - len(past))
            case["hist_sid"], case["hist_promotion_id"] = zip(*padded)
            cases.append(case)

        batch = self._pack({key: np.asarray([c[key] for c in cases], dtype=np.float32) for key in cases[0]})
        raw = self.model.predict_with_graphs(batch, extra_graphs=extra_graphs)
        return {
            "model_kosu_id": RUN,
            "skor_zamani": datetime.now(timezone.utc).isoformat(),
            "tahminler": [
                {"kupon_id": o["kupon_id"], "skor": float(v)}
                for o, v in zip(offers, self.calibrate(raw), strict=True)
            ],
        }

    def score(self, sessions: list[str]) -> dict:
        import torch

        if (
            not isinstance(sessions, list)
            or not 1 <= len(sessions) <= 100
            or any(not isinstance(item, str) or item not in self.index for item in sessions)
            or len(set(sessions)) != len(sessions)
        ):
            raise ValueError("Kaynak oturum seçimi geçersiz.")
        if any(
            not any(key.startswith("b_") for key in self.base_graphs.get(self.session_ids[item], {}))
            for item in sessions
        ):
            raise ValueError("Teklif öncesi davranış grafı eksik.")
        batch = torch.stack([self.index[item][1][self.index[item][2]] for item in sessions])
        raw = self.model.predict_with_graphs(batch)
        values = self.calibrate(raw)
        produced = datetime.now(timezone.utc).isoformat()
        return {
            "model_kosu_id": RUN,
            "skor_zamani": produced,
            "tahminler": [
                {
                    "oturum_id": item,
                    "kaynak_musteri_id": self.index[item][3],
                    "kaynak_kupon_id": self.index[item][4],
                    "kaynak_toplama_sirasi": self.index[item][5],
                    "veri_bolumu": self.index[item][0],
                    "skor": float(score),
                }
                for item, score in zip(sessions, values)
            ],
        }

    def calibrate(self, raw):
        import numpy as np

        cal = self.recorded["calibration"]
        clipped = np.clip(raw.astype(np.float64), 1e-7, 1 - 1e-7)
        values = (
            1 / (1 + np.exp(-(cal["slope"] * np.log(clipped / (1 - clipped)) + cal["intercept"])))
            if cal["applied"]
            else raw
        )
        if not all(math.isfinite(float(value)) and 0 <= value <= 1 for value in values):
            raise ValueError("Model sonlu bir olasılık üretmedi.")
        return values
