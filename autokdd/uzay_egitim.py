"""Vitrin davranışlarından 3B müşteri haritasını düzenli olarak yeniden eğitir."""
import argparse
from hashlib import sha256
import json
import logging
import os
import time

import numpy as np
import psycopg
from psycopg.types.json import Jsonb
from sklearn.cluster import KMeans

from .db import connect


LOGGER = logging.getLogger(__name__)
ALGORITHM = "KMeans"
FEATURE_VERSION = "vitrin-sayimlari-log1p-v2"


def _build_balanced_edges(rows, features, max_neighbors=5):
    """Her müşteri için en yakın komşuları, eşit uzaklıktaki düğümleri dengeli dağıtarak bağlar."""
    n = len(rows)
    k = min(max_neighbors, n - 1)
    if k <= 0:
        return {}

    # Eşit uzaklıkta hep ilk sıradaki düğümlere yığılmayı önlemek için döngüsel sıra kullanılır.
    diffs = features[:, None, :] - features[None, :, :]
    dist_matrix = np.linalg.norm(diffs, axis=2)
    edges = {}
    for i in range(n):
        candidates = []
        for j in range(n):
            if i == j:
                continue
            dist = float(dist_matrix[i, j])
            # Eşit uzaklıklarda her düğüm kendi komşu halkasına dengeli bağlanır.
            cyclic = (j - i) % n
            ring_rank = min(cyclic, n - cyclic)
            candidates.append((round(dist, 9), ring_rank, cyclic, dist, j))
        candidates.sort()
        for _, _, _, dist, j in candidates[:k]:
            pair = tuple(sorted((rows[i][0], rows[j][0])))
            edges[pair] = 1.0 / (1.0 + dist)
    return edges


def _fit_space(rows):
    features = np.log1p(np.asarray([row[1:] for row in rows], dtype=np.float64))
    model = KMeans(n_clusters=3, n_init=10, random_state=42).fit(features)

    # Aynı eğitim girdisinde küme numaraları merkez sırasına göre belirlenir.
    order = sorted(range(3), key=lambda index: tuple(model.cluster_centers_[index]))
    cluster_ids = {index: number for number, index in enumerate(order)}
    centers = model.cluster_centers_[order]
    origin = (features.max(axis=0) + features.min(axis=0)) / 2
    scale = max(float(np.abs(features - origin).max()), 1.0)
    locations = (features - origin) / scale
    distances = np.linalg.norm(features - model.cluster_centers_[model.labels_], axis=1)
    uniqueness = -np.expm1(-distances)
    nodes = [
        (row[0], *location.tolist(), float(score), cluster_ids[label])
        for row, location, score, label in zip(rows, locations, uniqueness, model.labels_)
    ]

    # Öklid uzaklığından benzerlik. Eşit uzaklıklarda düğümler dengeli eşleştirilir.
    edges = _build_balanced_edges(rows, features, max_neighbors=5)

    return nodes, edges, centers.tolist(), ((centers - origin) / scale).tolist(), float(model.inertia_)


def train_once(dsn):
    """Yeni veri varsa modeli eğitir ve tamamlanan koşuyu atomik olarak yayımlar."""
    with connect(dsn) as conn:
        # Tek yayıncı. Kilit, başarısız eğitimde de işlemle birlikte bırakılır.
        if not conn.execute("SELECT pg_try_advisory_xact_lock(8042027)").fetchone()[0]:
            return {"durum": "egitim_suruyor"}

        rows = conn.execute("""
            SELECT musteri_id,
                   count(*) FILTER (WHERE olay_turu = 'urun_goruntuleme'),
                   count(*) FILTER (WHERE olay_turu = 'sepete_ekle'),
                   count(*) FILTER (WHERE olay_turu = 'siparis_ver')
            FROM vtysp.vitrin_olaylari
            WHERE olay_turu IN ('urun_goruntuleme', 'sepete_ekle', 'siparis_ver')
            GROUP BY musteri_id
            ORDER BY musteri_id
        """).fetchall()
        if len({row[1:] for row in rows}) < 3:
            return {"durum": "yetersiz_veri", "musteri_sayisi": len(rows)}

        signature = sha256(json.dumps([FEATURE_VERSION, rows], separators=(",", ":")).encode()).hexdigest()
        latest = conn.execute("""
            SELECT kosu_id, veri_imzasi FROM vtysp.davranis_kume_kosulari
            ORDER BY kosu_id DESC LIMIT 1
        """).fetchone()
        if latest and signature == latest[1]:
            return {"durum": "veri_degismedi", "kosu_id": latest[0], "musteri_sayisi": len(rows)}

        nodes, edges, centers, map_centers, inertia = _fit_space(rows)
        # Silinen koordinatların bağları FK üzerinden aynı işlemde kaldırılır.
        conn.execute("DELETE FROM vtysp.davranis_uzay_koordinatlari")
        with conn.cursor() as cursor:
            with cursor.copy("""
                COPY vtysp.davranis_uzay_koordinatlari
                    (musteri_id, x, y, z, uniqueness_score, cluster_id) FROM STDIN
            """) as copy:
                for node in nodes:
                    copy.write_row(node)
            with cursor.copy("""
                COPY vtysp.davranis_uzay_baglari
                    (kaynak_musteri_id, hedef_musteri_id, weight) FROM STDIN
            """) as copy:
                for pair, weight in edges.items():
                    copy.write_row((*pair, weight))
        run_id = conn.execute("""
            INSERT INTO vtysp.davranis_kume_kosulari
                (algoritma, veri_imzasi, musteri_sayisi, merkezler, harita_merkezleri, inertia)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING kosu_id
        """, (ALGORITHM, signature, len(rows), Jsonb(centers), Jsonb(map_centers), inertia)).fetchone()[0]
        return {"durum": "egitildi", "kosu_id": run_id, "musteri_sayisi": len(rows), "inertia": inertia}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bir-kez", action="store_true", help="Bir eğitim kontrolü yap ve çık.")
    parser.add_argument("--dsn", default=os.environ.get("VTYS_DEMO_DSN", "dbname=vtys"))
    parser.add_argument("--aralik", type=int, default=os.environ.get("VTYS_UZAY_EGITIM_ARALIGI", "300"))
    args = parser.parse_args()
    if args.aralik < 1:
        parser.error("Eğitim aralığı en az 1 saniye olmalı.")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args.bir_kez:
        print(json.dumps(train_once(args.dsn)))
        return

    while True:
        try:
            LOGGER.info("Eğitim kontrolü %s", json.dumps(train_once(args.dsn)))
        except psycopg.Error as error:
            LOGGER.warning("Eğitim yayımlanamadı (%s). Son başarılı harita kullanımda.", type(error).__name__)
        time.sleep(args.aralik)


if __name__ == "__main__":
    main()
