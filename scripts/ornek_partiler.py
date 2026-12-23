"""Create and validate reproducible AutoKDD v1 demo fixtures."""
import argparse
import json
from copy import deepcopy
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "examples/ornek_parti"


def batch(name, day, rows):
    date = f"2026-12-{day}"
    for row in rows:
        row.update(gecerlilik_baslangici=f"{date}T00:00:00+03:00",
                   gecerlilik_bitisi=f"2026-12-{day+1}T00:00:00+03:00")
        row["skor_bilgisi"]["skor_zamani"] = f"{date}T09:50:00+03:00"
    return dict(sozlesme_surumu=1, parti_id=f"b02-{name}", veri_alani="vtysp",
                kaynak="elle", olusturma_zamani=f"{date}T09:55:00+03:00",
                teklif_kesimi=f"{date}T10:00:00+03:00", satirlar=rows)


def fixtures():
    rows = []
    for key, minimum, score in [('a', 300, .64), ('b', 250, .59), ('c', 200, .55)]:
        rows.append(dict(satir_anahtari=key, urun_id="b02-urun",
                         kampanya_id="b02-puan" if key == "b" else "b02-standart",
                         kombinasyon_id=f"b02-{key}", kupon_id=f"kupon-b02-{key}",
                         indirim_tutari="30.00", minimum_sepet_tutari=f"{minimum}.00",
                         para_birimi="TRY", skor_bilgisi={"skor": score}))
    source = json.loads((ROOT / "examples/dmbgn_demo_parti.json").read_text(encoding="utf-8"))
    for row in source["satirlar"]:
        # Reuse only catalog attributes, never the original customer's score or session.
        del row["dmbgn_esleme"]
        row["skor_bilgisi"] = {"skor": {"demo-kupon-344": .95, "demo-kupon-319": .80}[row["kupon_id"]]}
        rows.append(row)
    for row in rows:
        row["musteri_id"] = "b02-musteri"
        row["skor_bilgisi"].update(tur="temsili", skor_hedefi="voucher_redeemed_if_collected",
                                  skor_kaynagi="B02", kosu_id="b02-v1")
    yield "gecmis", batch("gecmis", 18, deepcopy(rows[:2]))
    yield "gecerli", batch("gecerli", 21, rows)
    invalid = deepcopy(rows[:2])
    invalid[1]["urun_id"] = "demo-urun-001"
    yield "hatali", batch("hatali", 21, invalid)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    schema = json.loads((ROOT / "contracts/autokdd-parti-v1.schema.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    OUT.mkdir(exist_ok=True)
    for name, data in fixtures():
        validator.validate(data)
        path = OUT / f"{name}.json"
        content = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        if args.check:
            if path.read_text(encoding="utf-8") != content:
                raise ValueError(f"Beklenmeyen parti içeriği: {path}")
        else:
            path.write_text(content, encoding="utf-8")
        print(name, len(data["satirlar"]))


if __name__ == "__main__":
    main()
