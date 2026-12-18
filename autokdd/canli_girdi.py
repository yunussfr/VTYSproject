"""Canlı DMBGN girdileri için zaman ve eğitim sözlüğü kontrolleri.

Bu modül tek başına tahmin üretmez; eksik kaynak verisini doldurmaz.
"""
import json
import math
from datetime import datetime
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "contracts/dmbgn-canli-girdi-v1.schema.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


def _time(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("Saat dilimli tarih gerekli.")
    return parsed


def validate_live_features(features, offer_time, preprocessing):
    """Girdi uygun değilse ValueError döndür; geçmişteki kaynak kimliklerini doğrula."""
    if not VALIDATOR.is_valid(features):
        raise ValueError("Canlı model girdisi eksik veya sözleşmeye uygun değil.")
    cutoff, snapshot = _time(offer_time), _time(features["veri_kesimi"])
    if snapshot > cutoff:
        raise ValueError("Model veri kesimi teklif zamanından sonra olamaz.")
    vocabularies = preprocessing["vocabularies"]
    required = (("promotion_id", features["kaynak_kupon_id"]),
                ("user_gender", features["profil"]["cinsiyet"]),
                ("user_age_level", features["profil"]["yas_seviyesi"]),
                ("user_purchase_level", features["profil"]["alisveris_seviyesi"]))
    if any(value not in vocabularies[name] for name, value in required):
        raise ValueError("Modelin tanımadığı kupon veya profil değeri.")
    for value in [*features["profil"].values(), *features["kupon"].values()]:
        if isinstance(value, (float, int)) and not math.isfinite(value):
            raise ValueError("Model girdileri sonlu olmalı.")
    previous = None
    seen = set()
    for row in features["gecmis"]:
        collected, redeemed = _time(row["toplama_zamani"]), _time(row["kullanim_zamani"])
        if (collected > redeemed or redeemed >= cutoff or redeemed > snapshot or
                row["kampanya_id"] == features["kampanya_id"] or
                row["kaynak_oturum_id"] not in preprocessing["session_ids"] or
                row["kaynak_kupon_id"] not in vocabularies["promotion_id"] or
                row["kaynak_oturum_id"] in seen or (previous is not None and collected < previous)):
            raise ValueError("Model geçmişi doğrulanamadı veya teklif anına uygun değil.")
        seen.add(row["kaynak_oturum_id"])
        previous = collected
    for row in features["davranislar"]:
        instant = _time(row["zaman"])
        if instant >= cutoff or instant > snapshot:
            raise ValueError("Davranış verisi teklif anından önce olmalı.")
    return True
