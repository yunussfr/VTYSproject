"""Rehearse the A → B chain with a fresh anonymous customer and check SQL."""
from test_o03 import check, manual, post, report


def main():
    batch = manual("o05")
    batch["satirlar"] = batch["satirlar"][:3]
    pid = batch["parti_id"]
    saved = post("/autokdd/dogrula", batch)
    check(saved.get("aktarilan") == 3, saved)
    print("Parti", pid, "Koşu", saved["kosu_id"])
    first = post("/teklif", dict(islem="ilk", parti_id=pid, musteri_id=pid, urun_id="b02-urun"))
    a = first["teklif"]
    check(a["kupon_id"] == "kupon-b02-a" and float(a["skor"]) == .64, a)
    rejected = post("/teklif", dict(islem="ret", teklif_id=a["teklif_id"]))
    check(rejected["durum"] == "reddedildi", rejected)
    b = post("/teklif", dict(islem="yeni", teklif_id=a["teklif_id"]))["teklif"]
    check(b["kupon_id"] == "kupon-b02-b" and float(b["skor"]) == .59, b)
    check(float(b["minimum_sepet_tutari"]) == 250 and float(b["indirim_tutari"]) == 30, b)
    for _ in range(2):
        result = post("/teklif", dict(islem="kabul", teklif_id=b["teklif_id"]))
        check(result["durum"] == "kabul_edildi" and result["kalici"], result)
    rows = report("teklif_gecmisi.sql", pid, urun_id="b02-urun")
    check([(r["kupon_id"], r["karar"], r["atama"], r["odul"]) for r in rows] == [
        ("kupon-b02-a", "ret", "0", "0"),
        ("kupon-b02-b", "kabul", "1", "1"),
        ("kupon-b02-c", "", "0", "0"),
    ], rows)
    check(rows[1]["onceki_teklif_id"] == a["teklif_id"] and rows[1]["puan"] == "10", rows)
    check(all(r["kosu_id"] == saved["kosu_id"] and r["skor_kaynagi"] == "B02"
              and r["model_kosu_id"] == "b02-v1" for r in rows), rows)
    for row in rows:
        print(row["kupon_id"], row["skor"], row["karar"] or "gösterilmedi",
              row["teklif_id"], "atama", row["atama"], "ödül", row["odul"], "puan", row["puan"] or 0)


if __name__ == "__main__":
    main()
