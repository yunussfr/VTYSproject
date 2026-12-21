"""3B müşteri uzayı koordinatları ve korelasyon bağları için tohumlama ve sorgu modülü."""
import argparse
from itertools import permutations
import math
import os
import random

from autokdd.db import connect as db_connect
from psycopg import sql
from psycopg.rows import dict_row

from .queries import query

CLUSTERS = (
    {
        "id": 0,
        "ad": "Premium",
        "etiket": "Sadık Müşteri Kümesi",
        "renk": "#f7cf64",
        "center": (-0.52, 0.24, 0.30),
    },
    {
        "id": 1,
        "ad": "Yeni",
        "etiket": "Yeni Müşteri Kümesi",
        "renk": "#54c6ff",
        "center": (0.58, -0.14, 0.24),
    },
    {
        "id": 2,
        "ad": "Standart",
        "etiket": "Standart Müşteri Kümesi",
        "renk": "#e6eef9",
        "center": (-0.06, -0.48, -0.34),
    },
)

CLUSTER_BY_NAME = {
    "0": 0,
    "premium": 0,
    "1": 1,
    "yeni": 1,
    "2": 2,
    "standart": 2,
}

BEHAVIOR_CLUSTERS = tuple(
    {"id": cluster["id"], "ad": f"Küme {cluster['id'] + 1}",
     "etiket": f"Davranış kümesi {cluster['id'] + 1}", "renk": cluster["renk"]}
    for cluster in CLUSTERS
)


def _clamp(value, low, high):
    return max(low, min(high, value))


def _dist2(a, b):
    dx = a["x"] - b["x"]
    dy = a["y"] - b["y"]
    dz = a["z"] - b["z"]
    return dx * dx + dy * dy + dz * dz


def _pick_customers(conn, limit):
    priority = ("demo-musteri-001", "dmbgn-1002", "b02-musteri")
    rows = conn.execute(
        """
        SELECT musteri_id
        FROM vtysp.kullanicilar
        ORDER BY
            CASE
                WHEN musteri_id = 'demo-musteri-001' THEN 0
                WHEN musteri_id = 'dmbgn-1002' THEN 1
                WHEN musteri_id = 'b02-musteri' THEN 2
                ELSE 3
            END,
            md5(musteri_id || '-uzay-v1'),
            musteri_id
        LIMIT %s
        """,
        (limit,),
    ).fetchall()
    selected = [row[0] for row in rows]
    # Keep priority order deterministic
    present = [cid for cid in priority if cid in selected]
    rest = [cid for cid in selected if cid not in present]
    return present + rest


def generate_synthetic_space(customer_ids, seed=42):
    """Müşteri listesi için 3 küme merkezli sentetik 3B koordinat ve korelasyon bağları üretir."""
    rng = random.Random(seed)
    nodes = []
    by_cluster = {0: [], 1: [], 2: []}

    for idx, cid in enumerate(customer_ids):
        if cid == "demo-musteri-001":
            cluster = CLUSTERS[0]
            x, y, z = 0.22, 0.30, 0.34
            uniqueness = 0.9400
        elif cid == "dmbgn-1002":
            cluster = CLUSTERS[0]
            x, y, z = -0.02, 0.24, 0.26
            uniqueness = 0.8700
        elif cid == "b02-musteri":
            cluster = CLUSTERS[1]
            x, y, z = 0.44, 0.08, 0.28
            uniqueness = 0.8900
        else:
            cluster = CLUSTERS[idx % 3]
            cx, cy, cz = cluster["center"]
            # Organik küresel + hafif elipsoidal dağılım
            spread = 0.36 if idx % 7 else 0.50
            x = round(_clamp(cx + rng.gauss(0.0, spread), -1.35, 1.35), 4)
            y = round(_clamp(cy + rng.gauss(0.0, spread * 0.92), -1.35, 1.35), 4)
            z = round(_clamp(cz + rng.gauss(0.0, spread * 0.95), -1.35, 1.35), 4)
            uniqueness = round(_clamp(0.28 + 0.68 * (rng.random() ** 0.85), 0.22, 0.98), 4)

        node = {
            "musteri_id": cid,
            "x": x,
            "y": y,
            "z": z,
            "uniqueness_score": uniqueness,
            "cluster_id": cluster["id"],
            "segment_adi": cluster["ad"],
            "segment_etiketi": cluster["etiket"],
        }
        nodes.append(node)
        by_cluster[cluster["id"]].append(node)

    # Her küme içinde en yakın 3–5 komşuya 0.60 - 0.99 arası korelasyon ağırlığı ata.
    edges = {}

    def add_edge(a_id, b_id, weight):
        if a_id == b_id:
            return
        src, dst = (a_id, b_id) if a_id < b_id else (b_id, a_id)
        w = round(_clamp(weight, 0.60, 0.99), 4)
        prev = edges.get((src, dst))
        if prev is None or w > prev:
            edges[(src, dst)] = w

    for cluster_id, members in by_cluster.items():
        if len(members) < 2:
            continue
        for node in members:
            k = 14 if node["musteri_id"] == "demo-musteri-001" else rng.randint(3, 5)
            dists = []
            for other in members:
                if other["musteri_id"] == node["musteri_id"]:
                    continue
                dists.append((_dist2(node, other), other))
            dists.sort(key=lambda item: item[0])
            nearest = dists[:k]
            if not nearest:
                continue
            max_d = math.sqrt(nearest[-1][0]) or 1.0
            for d2, other in nearest:
                d = math.sqrt(d2)
                proximity = 1.0 - min(d / (max_d * 1.18 + 1e-6), 1.0)
                if node["musteri_id"] == "demo-musteri-001" and other["musteri_id"] == "dmbgn-1002":
                    weight = 0.8800
                elif node["musteri_id"] == "demo-musteri-001":
                    weight = 0.64 + 0.23 * proximity + rng.uniform(-0.015, 0.015)
                else:
                    weight = 0.61 + 0.36 * proximity + rng.uniform(-0.025, 0.025)
                add_edge(node["musteri_id"], other["musteri_id"], weight)

    # Kümeler arası görsel ve yapısal köprü bağları (ör. %12 düğüm için 1 köprü bağı)
    for idx, node in enumerate(nodes):
        if node["musteri_id"] == "demo-musteri-001":
            # Seçili örnek müşteri için diğer kümelerden birkaç dikkat çekici bağ
            for target_cluster in (1, 2):
                others = by_cluster[target_cluster]
                if not others:
                    continue
                closest = sorted(others, key=lambda o: _dist2(node, o))[:3]
                for other in closest:
                    add_edge(node["musteri_id"], other["musteri_id"], rng.uniform(0.66, 0.81))
            continue
        if idx % 8 != 0:
            continue
        other_cluster = (node["cluster_id"] + 1 + (idx % 2)) % 3
        others = by_cluster[other_cluster]
        if not others:
            continue
        best = min(others, key=lambda o: _dist2(node, o))
        add_edge(node["musteri_id"], best["musteri_id"], rng.uniform(0.61, 0.76))

    edge_rows = [(src, dst, weight) for (src, dst), weight in sorted(edges.items())]
    return nodes, edge_rows


def seed_customer_space(dsn, limit=900, seed=42):
    """PostgreSQL'deki iki yardımcı uzay tablosunu sentetik verilerle doldurur."""
    limit = int(_clamp(limit, 10, 5000))
    with db_connect(dsn) as conn:
        customer_ids = _pick_customers(conn, limit)
        if not customer_ids:
            return {"musteri_sayisi": 0, "bag_sayisi": 0}
        nodes, edge_rows = generate_synthetic_space(customer_ids, seed=seed)
        with conn.cursor() as cur:
            cur.execute("TRUNCATE vtysp.musteri_korelasyon_baglari, vtysp.musteri_uzay_koordinatlari")
            cur.executemany(
                """
                INSERT INTO vtysp.musteri_uzay_koordinatlari
                    (musteri_id, x, y, z, uniqueness_score, cluster_id)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                [
                    (
                        n["musteri_id"],
                        n["x"],
                        n["y"],
                        n["z"],
                        n["uniqueness_score"],
                        n["cluster_id"],
                    )
                    for n in nodes
                ],
            )
            cur.executemany(
                """
                INSERT INTO vtysp.musteri_korelasyon_baglari
                    (kaynak_musteri_id, hedef_musteri_id, weight)
                VALUES (%s, %s, %s)
                """,
                edge_rows,
            )
        conn.commit()
    return {"musteri_sayisi": len(nodes), "bag_sayisi": len(edge_rows)}


def parse_cluster_filter(raw):
    if not raw:
        return None
    key = str(raw).strip().lower()
    if key in ("", "tumu", "all", "hepsi"):
        return None
    if key in CLUSTER_BY_NAME:
        return CLUSTER_BY_NAME[key]
    raise ValueError("Geçersiz küme filtresi.")


def _empty_space(clusters, total=0):
    return {
        "toplam_musteri": total,
        "uzay_toplam": 0,
        "filtre_toplam": 0,
        "gosterilen": 0,
        "daha_fazla_var": False,
        "kumeler": [dict(c, sayi=0) for c in clusters],
        "dugumler": [],
        "baglar": [],
    }


def _average_center_shift(current, previous):
    # Küme numaraları yeniden eğitimde yer değiştirebilir.
    return min(
        sum(math.dist(center, matched) for center, matched in zip(current, order))
        for order in permutations(previous)
    ) / len(current)


def customer_space(dsn, limit=300, min_weight=0.60, cluster=None, search="", selected="", *, behavior=False):
    """3B uzay görünümü için düğümleri, korelasyon bağlarını ve özet metrikleri döndürür."""
    clusters = BEHAVIOR_CLUSTERS if behavior else CLUSTERS
    if not dsn:
        data = _empty_space(clusters)
        return dict(data, egitim=None) if behavior else data

    coordinates = sql.Identifier("vtysp", "davranis_uzay_koordinatlari" if behavior else "musteri_uzay_koordinatlari")
    links = sql.Identifier("vtysp", "davranis_uzay_baglari" if behavior else "musteri_korelasyon_baglari")

    limit = int(_clamp(limit, 1, 1500))
    min_weight = float(_clamp(min_weight, 0.0, 1.0))
    cluster_id = parse_cluster_filter(cluster)
    search = (search or "").strip()
    selected = (selected or "").strip()

    with db_connect(dsn, row_factory=dict_row) as conn:
        if behavior:
            # Merkezleri, noktaları ve bağları aynı eğitim koşusundan oku.
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        total_customers = query(
            conn, "uzay_toplam_musteri", "SELECT count(*) AS n FROM vtysp.kullanicilar", ()
        ).fetchone()["n"]
        if behavior:
            runs = conn.execute("""
                SELECT kosu_id, egitim_zamani, algoritma, musteri_sayisi, merkezler, harita_merkezleri, inertia
                FROM vtysp.davranis_kume_kosulari ORDER BY kosu_id DESC LIMIT 2
            """).fetchall()
            if not runs:
                return dict(_empty_space(clusters, total_customers), egitim=None)
            run = runs[0]
            if len(runs) == 2:
                run["onceki_kosu_id"] = runs[1]["kosu_id"]
                run["ortalama_merkez_kaymasi"] = _average_center_shift(run["merkezler"], runs[1]["merkezler"])

        cluster_rows = query(
            conn,
            "uzay_kume_dagilimi",
            sql.SQL("""
            SELECT cluster_id, count(*) AS n
            FROM {coordinates}
            GROUP BY cluster_id
            """).format(coordinates=coordinates),
            (),
        ).fetchall()
        counts_by_cluster = {row["cluster_id"]: row["n"] for row in cluster_rows}
        space_total = sum(counts_by_cluster.values())

        # Öncelik: seçili müşteri + arama eşleşmeleri + demo-musteri-001 + seçilinin komşuları + yüksek uniqueness_score
        node_rows = query(
            conn,
            "uzay_dugumleri",
            sql.SQL("""
            WITH odak_komsular AS (
                SELECT hedef_musteri_id AS komsu_id
                FROM {links}
                WHERE %(odak)s <> '' AND kaynak_musteri_id = %(odak)s AND weight >= %(min_weight)s
                UNION
                SELECT kaynak_musteri_id AS komsu_id
                FROM {links}
                WHERE %(odak)s <> '' AND hedef_musteri_id = %(odak)s AND weight >= %(min_weight)s
            ),
            sirali AS (
                SELECT
                    u.musteri_id,
                    u.x,
                    u.y,
                    u.z,
                    u.uniqueness_score,
                    u.cluster_id,
                    mk.segment_adi,
                    mk.segment_etiketi,
                    CASE
                        WHEN %(selected)s <> '' AND u.musteri_id = %(selected)s THEN 0
                        WHEN u.musteri_id = 'demo-musteri-001' THEN 1
                        WHEN %(search)s <> '' AND (
                            strpos(lower(u.musteri_id), lower(%(search)s)) > 0
                            OR strpos(lower(coalesce(k.kaynak_kullanici_id, '')), lower(%(search)s)) > 0
                            OR strpos(lower(coalesce(p.ad_soyad, '')), lower(%(search)s)) > 0
                        ) THEN 2
                        WHEN ok.komsu_id IS NOT NULL THEN 3
                        ELSE 4
                    END AS oncelik,
                    p.ad_soyad
                FROM {coordinates} u
                JOIN vtysp.musteri_kumeleri mk USING (cluster_id)
                JOIN vtysp.kullanicilar k USING (musteri_id)
                LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
                LEFT JOIN odak_komsular ok ON ok.komsu_id = u.musteri_id
                WHERE (%(cluster_id)s::smallint IS NULL OR u.cluster_id = %(cluster_id)s::smallint)
                   OR (%(selected)s <> '' AND u.musteri_id = %(selected)s)
                   OR (%(search)s <> '' AND (
                       strpos(lower(u.musteri_id), lower(%(search)s)) > 0
                       OR strpos(lower(coalesce(k.kaynak_kullanici_id, '')), lower(%(search)s)) > 0
                       OR strpos(lower(coalesce(p.ad_soyad, '')), lower(%(search)s)) > 0
                   ))
            )
            SELECT musteri_id, x, y, z, uniqueness_score, cluster_id, segment_adi, segment_etiketi, ad_soyad,
                   count(*) OVER () AS filtre_toplam
            FROM sirali
            ORDER BY oncelik, uniqueness_score DESC, musteri_id
            LIMIT %(limit)s
            """).format(coordinates=coordinates, links=links),
            {
                "selected": selected,
                "odak": selected or "demo-musteri-001",
                "min_weight": min_weight,
                "search": search,
                "cluster_id": cluster_id,
                "limit": limit,
            },
        ).fetchall()
        filtered_total = node_rows[0]["filtre_toplam"] if node_rows else 0

        node_ids = [row["musteri_id"] for row in node_rows]
        edges = []
        stats = {}
        names = {row["musteri_id"]: row["ad_soyad"] for row in node_rows}
        if node_ids:
            edge_rows = query(
                conn,
                "uzay_baglari",
                sql.SQL("""
                SELECT kaynak_musteri_id, hedef_musteri_id, weight
                FROM {links}
                WHERE weight >= %(min_weight)s
                  AND kaynak_musteri_id = ANY(%(ids)s)
                  AND hedef_musteri_id = ANY(%(ids)s)
                ORDER BY weight DESC
                """).format(links=links),
                {"min_weight": min_weight, "ids": node_ids},
            ).fetchall()
            edges = [
                {
                    "kaynak": row["kaynak_musteri_id"],
                    "hedef": row["hedef_musteri_id"],
                    "weight": float(row["weight"]),
                }
                for row in edge_rows
            ]

            stat_rows = query(
                conn,
                "uzay_dugum_istatistik",
                sql.SQL("""
                WITH yonlu AS (
                    SELECT kaynak_musteri_id AS musteri_id, hedef_musteri_id AS komsu_id, weight
                    FROM {links}
                    WHERE weight >= %(min_weight)s AND kaynak_musteri_id = ANY(%(ids)s)
                    UNION ALL
                    SELECT hedef_musteri_id AS musteri_id, kaynak_musteri_id AS komsu_id, weight
                    FROM {links}
                    WHERE weight >= %(min_weight)s AND hedef_musteri_id = ANY(%(ids)s)
                ),
                sirali AS (
                    SELECT
                        musteri_id,
                        komsu_id,
                        weight,
                        count(*) OVER (PARTITION BY musteri_id) AS bag_sayisi,
                        row_number() OVER (PARTITION BY musteri_id ORDER BY weight DESC, komsu_id) AS rn
                    FROM yonlu
                )
                SELECT musteri_id, bag_sayisi, komsu_id, weight
                FROM sirali
                WHERE rn = 1
                """).format(links=links),
                {"min_weight": min_weight, "ids": node_ids},
            ).fetchall()
            stats = {row["musteri_id"]: row for row in stat_rows}
            # En güçlü bağın karşı ucu haritada olmayabilir; adı ayrıca okunur.
            neighbour_ids = sorted({row["komsu_id"] for row in stat_rows} - set(node_ids))
            if neighbour_ids:
                names.update({row["musteri_id"]: row["ad_soyad"] for row in conn.execute(
                    "SELECT musteri_id, ad_soyad FROM vtysp.musteri_profilleri WHERE musteri_id = ANY(%s)",
                    (neighbour_ids,)).fetchall()})

    dugumler = []
    for row in node_rows:
        st = stats.get(row["musteri_id"])
        cluster_info = clusters[row["cluster_id"]] if behavior else None
        dugumler.append(
            {
                "id": row["musteri_id"],
                "ad": row["ad_soyad"],
                "x": float(row["x"]),
                "y": float(row["y"]),
                "z": float(row["z"]),
                "uniqueness_score": float(row["uniqueness_score"]),
                "cluster_id": int(row["cluster_id"]),
                "segment": cluster_info["ad"] if behavior else row["segment_adi"],
                "segment_etiketi": cluster_info["etiket"] if behavior else row["segment_etiketi"],
                "bag_sayisi": int(st["bag_sayisi"]) if st else 0,
                "en_guclu_bag": (
                    {"hedef": st["komsu_id"], "ad": names.get(st["komsu_id"]), "weight": float(st["weight"])} if st else None
                ),
            }
        )

    kumeler = [
        {
            "id": c["id"],
            "ad": c["ad"],
            "etiket": c["etiket"],
            "renk": c["renk"],
            "sayi": int(counts_by_cluster.get(c["id"], 0)),
        }
        for c in clusters
    ]

    data = {
        "toplam_musteri": int(total_customers),
        "uzay_toplam": int(space_total),
        "filtre_toplam": int(filtered_total),
        "gosterilen": len(dugumler),
        "daha_fazla_var": len(dugumler) < filtered_total,
        "kumeler": kumeler,
        "dugumler": dugumler,
        "baglar": edges,
    }
    if behavior:
        data["egitim"] = run
    return data


def main():
    parser = argparse.ArgumentParser(
        description="Mevcut müşteri tablosundan sentetik 3B uzay koordinatları ve korelasyon bağları oluşturur."
    )
    parser.add_argument(
        "--dsn",
        default=os.environ.get("VTYS_DEMO_DSN", "dbname=vtys"),
        help="PostgreSQL bağlantı dizesi (varsayılan: VTYS_DEMO_DSN veya dbname=vtys)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=900,
        help="Uzaya yerleştirilecek müşteri sayısı (varsayılan: 900)",
    )
    parser.add_argument(
        "--tohum",
        type=int,
        default=42,
        help="Deterministik rastgelelik tohumu (varsayılan: 42)",
    )
    args = parser.parse_args()
    result = seed_customer_space(args.dsn, limit=args.limit, seed=args.tohum)
    print(
        f"3B uzay dolduruldu: {result['musteri_sayisi']} müşteri koordinatı, "
        f"{result['bag_sayisi']} korelasyon bağı yazıldı."
    )


if __name__ == "__main__":
    main()
