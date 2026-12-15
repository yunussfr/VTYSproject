"""AutoKDD v1 validation for manual and generated demo batches, before persistence."""
import json
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


SCHEMA = Draft202012Validator(read("contracts/autokdd-parti-v1.schema.json"),
                              format_checker=FormatChecker())
FIELDS = ("urun_id", "kampanya_id", "kombinasyon_id", "kupon_id", "indirim_tutari",
          "minimum_sepet_tutari", "para_birimi")
CATALOG = {row["kupon_id"]: {k: row[k] for k in FIELDS}
           for row in read("examples/b02/gecerli.json")["satirlar"]}


def validate(batch):
    errors = []
    result = dict(parti_id=batch.get("parti_id"), kaynak=batch.get("kaynak"),
                  kosu_id=uuid4().hex, durum="hatali", hatalar=errors)

    def error(row, field, code, message):
        errors.append(dict(satir_anahtari=row.get("satir_anahtari") if isinstance(row, dict) else None,
                           alan=field, kod=code, mesaj=message))

    for issue in SCHEMA.iter_errors(batch):
        path = list(issue.absolute_path)
        row = batch["satirlar"][path[1]] if len(path) > 1 and path[0] == "satirlar" else None
        field = str(path[-1]) if path else "parti"
        if issue.validator == "required":
            field = issue.message.split("'")[1]
        error(row, field, "sozlesme", "Alan v1 sözleşmesine uymuyor.")
    if batch.get("veri_alani") != "demo" or batch.get("kaynak") not in ("elle", "uretici"):
        error(None, "kaynak", "gecersiz_kaynak", "Yalnız elle girilen veya üretilen demo partileri kabul edilir.")
    if errors:
        return result

    cutoff = datetime.fromisoformat(batch.get("teklif_kesimi", batch["olusturma_zamani"]))
    keys, coupons = set(), set()
    for row in batch["satirlar"]:
        key, coupon = row["satir_anahtari"], row["kupon_id"]
        if key in keys:
            error(row, "satir_anahtari", "tekrar_satir_anahtari", "Satır anahtarı tekrarlanıyor.")
        keys.add(key)
        pair = (row["musteri_id"], coupon)
        if pair in coupons:
            error(row, "kupon_id", "tekrar_kupon", "Bu müşteriye aynı kupon iki kez girildi.")
        coupons.add(pair)
        expected = CATALOG.get(coupon)
        if not expected:
            error(row, "kupon_id", "bilinmeyen_kupon", "Kupon demo kataloğunda yok.")
        else:
            for field, value in expected.items():
                if row[field] != value:
                    code = "urun_kombinasyon_eslesmiyor" if field == "urun_id" else "katalog_uyusmazligi"
                    error(row, field, code, f"Katalogdaki değer {value} olmalı.")
        if not (datetime.fromisoformat(row["gecerlilik_baslangici"]) <= cutoff
                < datetime.fromisoformat(row["gecerlilik_bitisi"])):
            error(row, "gecerlilik_bitisi", "gecersiz_tarih_araligi", "Teklif zamanı aralığın dışında.")
        score = row.get("skor_bilgisi")
        if score and (score["tur"] != "temsili" or datetime.fromisoformat(score["skor_zamani"]) > cutoff):
            error(row, "skor_bilgisi", "gecersiz_skor", "Teklif anında bilinen temsili skor girin.")
    if not errors:
        result["durum"] = "dogrulandi"
    return result
