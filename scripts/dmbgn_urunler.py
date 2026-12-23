"""DMBGN ürünlerini ve kupon oturumlarından çıkan ürün–kombinasyon bağlarını CSV olarak dışa aktarır.

Ürünler `item_df` tablosundan gelir. Kategori, ürünün davranış kayıtlarında en sık görülen
`item_category_id` değeridir. Bir ürün, kupon oturumunda sepete eklendiği veya sipariş edildiği
kaynak kuponun B01 kombinasyonuna bağlanır. Çıktılar migration ile PostgreSQL'e yüklenir.
"""
import argparse
import csv
import gzip
import pickle
import sys
from pathlib import Path
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dmbgn_demo import DATA_SHA256  # noqa: E402

import hashlib  # noqa: E402

import pandas as pd  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def load_frames(path):
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != DATA_SHA256:
            raise ValueError("Kaynak veri arşivinin SHA-256 özeti uyuşmuyor")
    # Yalnız özeti doğrulanan kaynak pickle açılır.
    with ZipFile(path) as archive, archive.open("kdd_data.pkl") as file:
        return tuple(pickle.load(file) for _ in range(3))


def build(log, sessions, items, coupons):
    items = items[["item_id", "brand_id", "price_level"]].copy()
    items["item_id"] = pd.to_numeric(items["item_id"], errors="raise").astype("int64")
    # item_df aynı ürünü birden çok satırda tutabilir; her alan için en sık değer, eşitlikte küçüğü alınır.
    def mode(column):
        counts = (items.dropna(subset=[column]).groupby(["item_id", column]).size().rename("n").reset_index()
                  .sort_values(["item_id", "n", column], ascending=[True, False, True]))
        return counts.drop_duplicates("item_id").set_index("item_id")[column]
    unique_ids = pd.Index(sorted(items["item_id"].unique()), name="item_id")
    items = pd.DataFrame({"brand_id": mode("brand_id"), "price_level": mode("price_level")},
                         index=unique_ids).reset_index()
    behaviour = sessions[["item_id", "item_category_id", "promotion_id"]].copy()
    behaviour["item_id"] = pd.to_numeric(behaviour["item_id"], errors="raise").astype("int64")

    categories = (behaviour.dropna(subset=["item_category_id"])
                  .groupby(["item_id", "item_category_id"]).size().rename("n").reset_index()
                  .sort_values(["item_id", "n", "item_category_id"], ascending=[True, False, True])
                  .drop_duplicates("item_id").set_index("item_id")["item_category_id"])
    items["kategori_id"] = items["item_id"].map(categories)

    combos = coupons.set_index("kaynak_kupon_id")["kombinasyon_id"]
    behaviour["kombinasyon_id"] = behaviour["promotion_id"].astype(str).map(combos)
    links = (behaviour.dropna(subset=["kombinasyon_id"])
             .groupby(["item_id", "kombinasyon_id"]).size().rename("oturum_davranisi").reset_index())
    links = links[links["item_id"].isin(items["item_id"])]

    def ident(value):
        return None if pd.isna(value) else str(int(value))

    products = [
        ("dmbgn-urun-" + str(row.item_id), str(row.item_id), ident(row.kategori_id),
         ident(row.brand_id), ident(row.price_level))
        for row in items.sort_values("item_id").itertuples(index=False)
    ]
    pairs = [("dmbgn-urun-" + str(row.item_id), row.kombinasyon_id, int(row.oturum_davranisi))
             for row in links.sort_values(["item_id", "kombinasyon_id"]).itertuples(index=False)]
    return products, pairs


def write(path, header, rows):
    # Sabit mtime ile aynı girdi bayt bayt aynı dosyayı üretir.
    with open(path, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as packed:
        text = (line for line in [header, *rows])
        wrapper = csv.writer(_Utf8(packed), lineterminator="\n")
        for line in text:
            wrapper.writerow(["" if value is None else value for value in line])


class _Utf8:
    def __init__(self, target):
        self.target = target

    def write(self, text):
        self.target.write(text.encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arsiv", type=Path, default=ROOT / "artifacts/dmbgn/kdd_data.pkl.zip")
    parser.add_argument("--cikti", type=Path, default=ROOT / "examples/dmbgn")
    args = parser.parse_args()
    log, sessions, items = load_frames(args.arsiv)
    coupons = pd.read_csv(ROOT / "examples/aday_havuzu/kuponlar.csv", dtype=str)
    products, pairs = build(log, sessions, items, coupons)
    args.cikti.mkdir(parents=True, exist_ok=True)
    write(args.cikti / "urunler.csv.gz",
          ("urun_id", "kaynak_urun_id", "kategori_id", "marka_id", "fiyat_seviyesi"), products)
    write(args.cikti / "urun_kombinasyonlari.csv.gz",
          ("urun_id", "kombinasyon_id", "oturum_davranisi"), pairs)
    linked = len({row[0] for row in pairs})
    print(f"{len(products):,} ürün, {linked:,} kuponlu ürün, {len(pairs):,} ürün–kombinasyon bağı")


if __name__ == "__main__":
    main()
