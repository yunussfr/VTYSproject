"""Export archive customers and verified model scores for the local PostgreSQL importer."""
import argparse
import json
import re
import sys
from decimal import Decimal
from pathlib import Path

from dmbgn_demo import TARGET, load_verified_log, score_data, timestamp, write_output

ROOT = Path(__file__).resolve().parents[1]


def build_payload(log, metrics, scores):
    users = sorted({str(user) for user in log["user_id"]})
    if any(not re.fullmatch(r"[0-9]+", user) for user in users):
        raise ValueError("Arşivde geçersiz müşteri kimliği var.")
    test = log.loc[log["dtype"].eq("test")].set_index("session_id")
    if not test.index.is_unique:
        raise ValueError("Kaynak test oturumları tekil olmalı.")
    source_name = f"DMBGN/{metrics['source_revision'][:8]}"
    scored_at = metrics["scored_at"]
    timestamp(scored_at)
    rows = []
    for (session, user, coupon), score in sorted(scores.items()):
        record = test.loc[session]
        cutoff = int(record["voucher_collect_time"])
        if (str(record["user_id"]), str(record["promotion_id"]), str(cutoff)) != (
                user, coupon, score["voucher_collect_time"]):
            raise ValueError(f"Kaynak oturum eşleşmiyor: {session}")
        if (score["skor_hedefi"], score["skor_kaynagi"], score["kosu_id"], score["skor_zamani"]) != (
                TARGET, source_name, metrics["run_id"], scored_at):
            raise ValueError(f"Skor kaynağı eşleşmiyor: {session}")
        value = Decimal(score["skor"])
        if not value.is_finite() or not 0 <= value <= 1:
            raise ValueError(f"Skor aralık dışında: {session}")
        rows.append([session, user, coupon, record["campaign_name"], str(record["voucher_discount"]),
                     str(record["voucher_min_spend"]), cutoff, str(value)])
    if len(rows) != len(test):
        raise ValueError("Skorlar kaynak test oturumlarının tamamını kapsamıyor.")
    return dict(run=metrics["run_id"], source=source_name, scored_at=scored_at, users=users, scores=rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT / "artifacts/dmbgn")
    parser.add_argument("--run", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{16}", args.run):
        parser.error("16 haneli tam koşu kimliği gerekli.")
    log = load_verified_log(args.root / "kdd_data.pkl.zip")
    metrics, scores = score_data(args.root / "dmbgn_runs" / args.run)
    data = build_payload(log, metrics, scores)
    if str(args.output) == "-":
        json.dump(data, sys.stdout, separators=(",", ":"))
        sys.stdout.flush()
        print(f"{len(data['users'])} benzersiz müşteri, {len(data['scores'])} doğrulanmış oturum skoru", file=sys.stderr)
        return
    write_output(args.output, lambda file: json.dump(data, file, separators=(",", ":")))
    print(f"{len(data['users'])} benzersiz müşteri, {len(data['scores'])} doğrulanmış oturum skoru")


if __name__ == "__main__":
    main()
