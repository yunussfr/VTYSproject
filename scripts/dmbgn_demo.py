"""Verify DMBGN mappings and export an AutoKDD demo batch without training."""

import argparse
import csv
import hashlib
import json
import math
import re
import sys
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZipFile


DATA_SHA256 = "664496193144557f9260bf68caf3ebf8fe712c4c1800addfc2d1542cb600ba82"
TARGET = "voucher_redeemed_if_collected"
SOURCE_KEYS = ("kaynak_oturum_id", "kaynak_kullanici_id", "kaynak_kupon_id")
PANEL_KEYS = ("musteri_id", "urun_id", "kampanya_id", "kombinasyon_id", "kupon_id")
SCORE_KEYS = ("skor", "skor_hedefi", "skor_kaynagi", "kosu_id", "skor_zamani")


def timestamp(value):
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None or "T" not in value:
        raise ValueError("Saat dilimi içeren ISO 8601 tarih-saat gerekli")
    return result


def amount(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,9})\.[0-9]{2}", value):
        raise ValueError("Tutar, iki ondalıklı negatif olmayan bir metin olmalı")
    return Decimal(value)


def load_verified_log(path):
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if digest != DATA_SHA256:
        raise ValueError("Kaynak veri arşivinin SHA-256 özeti uyuşmuyor")

    # Only deserialize the pinned, verified upstream pickle.
    import pickle

    with ZipFile(path) as archive, archive.open("kdd_data.pkl") as file:
        return pickle.load(file)


def source_data(path, session_ids):
    log = load_verified_log(path)
    selected = log.loc[log["session_id"].isin(session_ids) & log["dtype"].eq("test")]
    selected = selected.set_index("session_id")
    if not selected.index.is_unique:
        raise ValueError("Kaynak test oturumları tekil olmalı")
    return selected.to_dict(orient="index")


def score_data(run_dir):
    metrics = json.loads((run_dir / "metrikler.json").read_text(encoding="utf-8"))
    expected = ("DMBGN", "full", run_dir.name, TARGET)
    if tuple(metrics[key] for key in ("model", "mode", "run_id", "target")) != expected:
        raise ValueError("Yalnızca kimliği ve hedefi doğrulanan tam koşu kullanılabilir")

    with (run_dir / "test_skorlari.csv").open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        required = {"session_id", "user_id", "promotion_id", "voucher_collect_time", *SCORE_KEYS}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Test skoru dosyasındaki zorunlu alanlar eksik")
        scores = {}
        for row in reader:
            key = tuple(row[field] for field in ("session_id", "user_id", "promotion_id"))
            if not all(key) or key in scores:
                raise ValueError(f"Geçersiz veya yinelenen kaynak anahtarı: {key}")
            scores[key] = row
    if len(scores) != metrics["test_rows"]:
        raise ValueError("Test skor sayısı metrik raporuyla uyuşmuyor")
    return metrics, scores


def build_batch(batch, metrics, scores, source):
    if (batch["sozlesme_surumu"], batch["veri_alani"], batch["kaynak"]) != (1, "vtysp", "dmbgn"):
        raise ValueError("Bu dışa aktarım yalnızca DMBGN kaynaklı demo partileri içindir")
    if not batch["parti_id"].strip() or not batch["satirlar"]:
        raise ValueError("Parti kimliği ve en az bir satır gerekli")
    cutoff = timestamp(batch["teklif_kesimi"])
    if not timestamp(metrics["scored_at"]) <= timestamp(batch["olusturma_zamani"]) <= cutoff:
        raise ValueError("Skor, parti ve teklif zamanlarının sırası geçersiz")

    csv_rows = []
    batch_rows = []
    row_keys, panel_keys, source_keys = set(), set(), set()
    same_offer = {}
    for row in batch["satirlar"]:
        row_id = row["satir_anahtari"]
        panel_key = tuple(row[field] for field in PANEL_KEYS)
        mapping = row["dmbgn_esleme"]
        source_key = tuple(mapping[field] for field in SOURCE_KEYS)
        try:
            if row_id in row_keys or panel_key in panel_keys or source_key in source_keys:
                raise ValueError("Yinelenen satır, aday veya kaynak eşlemesi")
            if row["para_birimi"] != "XTS" or not (timestamp(row["gecerlilik_baslangici"]) <= cutoff
                                                     < timestamp(row["gecerlilik_bitisi"])):
                raise ValueError("Demo para birimi veya teklif zamanındaki kupon geçerliliği uyuşmuyor")

            score = scores[source_key]
            log = source[source_key[0]]
            actual = (str(log["user_id"]), str(log["promotion_id"]), log["campaign_name"],
                      Decimal(str(log["voucher_discount"])), Decimal(str(log["voucher_min_spend"])))
            declared = (*source_key[1:], mapping["kaynak_kampanya_id"],
                        amount(row["indirim_tutari"]), amount(row["minimum_sepet_tutari"]))
            if actual != declared or str(log["voucher_collect_time"]) != score["voucher_collect_time"]:
                raise ValueError("Kaynak kimlikleri, kupon koşulları veya toplama sırası uyuşmuyor")

            snapshot = source_key[1], score["voucher_collect_time"]
            if same_offer.setdefault(panel_key[:2], snapshot) != snapshot:
                raise ValueError("Aynı demo müşteri ve ürün adayları kaynak kullanıcı ve kesimini paylaşmalı")
            probability = float(score["skor"])
            provenance = (TARGET, f"DMBGN/{metrics['source_revision'][:8]}", metrics["run_id"], metrics["scored_at"])
            if tuple(score[field] for field in SCORE_KEYS[1:]) != provenance:
                raise ValueError("Skor kaynağı, hedefi, koşusu veya zamanı uyuşmuyor")
            if not math.isfinite(probability) or not 0 <= probability <= 1:
                raise ValueError("Skor sonlu ve 0–1 aralığında olmalı")
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"{row_id}: {error}") from error

        row_keys.add(row_id)
        panel_keys.add(panel_key)
        source_keys.add(source_key)
        source_order = int(score["voucher_collect_time"])
        score_fields = {field: score[field] for field in SCORE_KEYS}
        csv_rows.append({**{field: mapping[field] for field in SOURCE_KEYS},
                         **{field: row[field] for field in PANEL_KEYS}, **score_fields,
                         "veri_alani": "vtysp", "kaynak_toplama_sirasi": source_order})
        batch_rows.append({**row, "skor_bilgisi": {**score_fields, "skor": probability, "tur": "hazir_dmbgn",
                                                 "kaynak_toplama_sirasi": source_order}})
    return {**batch, "satirlar": batch_rows}, csv_rows


def validate_schema(batch, schema_path):
    from jsonschema import Draft202012Validator

    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)
    error = next(validator.iter_errors(batch), None)
    if error is not None:
        field = ".".join(map(str, error.absolute_path)) or "parti"
        raise ValueError(f"{field}: {error.message}")


def write_output(path, write):
    with NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", newline="", delete=False) as file:
        temporary = Path(file.name)
    try:
        with temporary.open("w", encoding="utf-8", newline="") as file:
            write(file)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    project = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=project / "artifacts" / "dmbgn")
    parser.add_argument("--run", required=True)
    parser.add_argument("--parti", type=Path, default=project / "examples" / "dmbgn_demo_parti.json")
    args = parser.parse_args()

    try:
        if not re.fullmatch(r"[0-9a-f]{16}", args.run):
            raise ValueError("16 haneli tam koşu kimliği gerekli")
        run_dir = args.root / "dmbgn_runs" / args.run
        batch = json.loads(args.parti.read_text(encoding="utf-8"))
        schema = project / "contracts" / "autokdd-parti-v1.schema.json"
        validate_schema(batch, schema)
        metrics, scores = score_data(run_dir)
        session_ids = {row["dmbgn_esleme"]["kaynak_oturum_id"] for row in batch["satirlar"]}
        source = source_data(args.root / "kdd_data.pkl.zip", session_ids)
        batch, rows = build_batch(batch, metrics, scores, source)
        validate_schema(batch, schema)

        def write_csv(file):
            writer = csv.DictWriter(file, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)

        batch_path = run_dir / "autokdd_demo_parti.json"
        csv_path = run_dir / "aday_skorlari.csv"
        write_output(batch_path, lambda file: file.write(json.dumps(batch, ensure_ascii=False, indent=2) + "\n"))
        write_output(csv_path, write_csv)
    except (OSError, ImportError, KeyError, TypeError, ValueError) as error:
        print(f"Aday aktarımı başarısız: {error}", file=sys.stderr)
        return 1

    print(f"{len(rows)} aday doğrulandı.\n{csv_path}\n{batch_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
