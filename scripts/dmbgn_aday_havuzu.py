"""Export the demo candidate pool from the verified DMBGN archive."""
import argparse
import csv
import json
from pathlib import Path

from dmbgn_demo import load_verified_log

ROOT = Path(__file__).resolve().parents[1]
KEY = ["campaign_name", "voucher_discount", "voucher_min_spend"]


def build(log):
    counts = log.groupby(KEY + ["promotion_id"]).size().rename("n").reset_index()
    if counts.n.sum() != len(log):
        raise ValueError("Eksik kampanya, tutar veya kupon kimliği")
    candidates, coupons = [], []
    seen = set()
    for (campaign, discount, minimum), group in counts.groupby(KEY, sort=True):
        total = int(group.n.sum())
        if total < 30:
            continue
        cid = f"demo-{campaign.lower()}"
        combo = f"{cid}-{discount}-{minimum}"
        candidates.append([combo, cid, campaign, f"{discount:.2f}", f"{minimum:.2f}",
                           "XTS", total, len(group)])
        for row in group.sort_values("promotion_id").itertuples():
            source = str(row.promotion_id)
            if source in seen:
                raise ValueError(f"Birden fazla adayla eşleşen kupon: {source}")
            seen.add(source)
            coupons.append([f"demo-kupon-{source}", combo, source, row.n])
    return candidates, coupons


def verify(candidates, coupons):
    if len(candidates) != 87 or sum(row[6] for row in candidates) != 60686:
        raise ValueError("B01 aday sayısı veya kapsamı değişti")
    index = {row[0]: row for row in candidates}
    mapping = {row[0]: row[1:3] for row in coupons}
    demo = json.loads((ROOT / "examples/dmbgn_demo_parti.json").read_text(encoding="utf-8"))
    for row in demo["satirlar"]:
        combo = row["kombinasyon_id"]
        source = row["dmbgn_esleme"]
        expected = [row["kampanya_id"], source["kaynak_kampanya_id"],
                    row["indirim_tutari"], row["minimum_sepet_tutari"], row["para_birimi"]]
        if (index[combo][1:6] != expected or
                mapping[row["kupon_id"]] != [combo, source["kaynak_kupon_id"]]):
            raise ValueError(f"Demo eşleşmesi tutarsız: {combo}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--out", type=Path, default=ROOT / "examples/aday_havuzu")
    args = parser.parse_args()
    log = load_verified_log(args.archive)
    candidates, coupons = build(log)
    verify(candidates, coupons)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, fields, rows in [
        ("adaylar", "kombinasyon_id kampanya_id kaynak_kampanya_id indirim_tutari "
         "minimum_sepet_tutari para_birimi kayit_sayisi kupon_sayisi", candidates),
        ("kuponlar", "kupon_id kombinasyon_id kaynak_kupon_id kayit_sayisi", coupons),
    ]:
        with (args.out / f"{name}.csv").open("w", encoding="utf-8", newline="") as file:
            writer = csv.writer(file, lineterminator="\n")
            writer.writerow(fields.split())
            writer.writerows(rows)
    print(f"{len(candidates)} aday, {len(coupons)} kupon, 60686/{len(log)} kayıt")


if __name__ == "__main__":
    main()
