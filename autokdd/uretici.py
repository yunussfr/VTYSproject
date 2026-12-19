"""Reproducible demo batches for the 21 December rehearsal."""
from hashlib import sha256

from .elle import CATALOG

VERSION = "b04-v1"


def generate(seed):
    if type(seed) is not int or not 0 <= seed <= 2147483647:
        raise ValueError("Tohum 0 ile 2147483647 arasında bir tam sayı olmalı.")
    prefix = f"{VERSION}-{seed}"
    customer = "demo-" + sha256(prefix.encode()).hexdigest()[:16]

    def batch(day, coupons):
        date = f"2026-12-{day}"
        batch_id = f"{prefix}-{day}"
        rows = []
        for index, coupon in enumerate(coupons, 1):
            key = f"aday-{index}"
            digest = sha256(f"{batch_id}-{key}".encode()).digest()
            percent = 40 + int.from_bytes(digest[:2], "big") % 51
            rows.append(dict(CATALOG[coupon], satir_anahtari=key, musteri_id=customer,
                             gecerlilik_baslangici=f"{date}T00:00:00+03:00",
                             gecerlilik_bitisi=f"2026-12-{day+1}T00:00:00+03:00",
                             skor_bilgisi=dict(skor=percent / 100, tur="temsili",
                                               skor_hedefi="voucher_redeemed_if_collected",
                                               skor_kaynagi=VERSION, kosu_id=batch_id,
                                               skor_zamani=f"{date}T09:50:00+03:00")))
        return dict(sozlesme_surumu=1, parti_id=batch_id, veri_alani="vtysp", kaynak="uretici",
                    uretici=dict(tohum=seed, surum=VERSION), satirlar=rows,
                    olusturma_zamani=f"{date}T09:55:00+03:00", teklif_kesimi=f"{date}T10:00:00+03:00")

    return [batch(18, ["demo-kupon-344", "demo-kupon-319"]),
            batch(21, ["kupon-b02-a", "kupon-b02-b", "kupon-b02-c"])]
