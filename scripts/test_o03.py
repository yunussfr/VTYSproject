"""Exercise the running Compose panel, CLI and SQL reports with demo data."""
import csv
import io
import json
import os
from pathlib import Path
import subprocess
from urllib.request import Request, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def compose(*args, stdin=None):
    result = subprocess.run(["docker", "compose", *args], cwd=ROOT, text=True,
                            input=stdin, capture_output=True, timeout=30)
    check(result.returncode == 0, result.stderr[-500:])
    return result.stdout.strip()


_COOKIE = []


def post(path, data):
    address = compose("port", "app", "8030")
    check(address.startswith("127.0.0.1:"), "Yerel panel portu bulunamadı")
    if not _COOKIE:
        # Panel uçları personel oturumu ister (README: Panele giriş).
        login = Request("http://" + address + "/giris", headers={"Content-Type": "application/json"},
                        data=json.dumps({"kullanici_adi": os.environ.get("VTYS_PERSONEL_KULLANICI", "yonetici@kuponatolyesi.test"),
                                         "sifre": os.environ.get("VTYS_PERSONEL_SIFRE", "local-demo-only")}).encode())
        with urlopen(login, timeout=15) as response:
            _COOKIE.append(response.headers["Set-Cookie"].split(";")[0])
    request = Request("http://" + address + path, data=json.dumps(data).encode(),
                      headers={"Content-Type": "application/json", "Cookie": _COOKIE[0]})
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def report(name, pid, area="vtysp", **params):
    args = ["exec", "-T", "db", "psql", "-X", "--csv", "-U", "vtys"]
    for key, value in dict(veri_alani=area, parti_id=pid, **params).items():
        args.extend(["-v", f"{key}={value}"])
    output = compose(*args, stdin=(ROOT / "sql" / name).read_text(encoding="utf-8"))
    return list(csv.DictReader(io.StringIO(output)))


def manual(tag):
    batch = json.loads((ROOT / "examples/b02/gecerli.json").read_text(encoding="utf-8"))
    batch["parti_id"] = tag + "-" + uuid4().hex[:12]
    for row in batch["satirlar"]:
        row["musteri_id"] = batch["parti_id"]
    return batch


def main():
    batch = manual("o03")
    pid = batch["parti_id"]
    first = post("/autokdd/dogrula", batch)
    check(first.get("aktarilan") == 5, first)
    retry = json.loads(compose("exec", "-T", "app", "python", "-m", "autokdd", "--parti", pid))
    runs = report("koşu_ozeti.sql", pid)
    check([r["kosu_id"] for r in runs] == [first["kosu_id"], retry["kosu_id"]], runs)
    check([r["aktarilan"] for r in runs] == ["5", "0"] and
          all(r["kalici_satir"] == r["skor_sayisi"] == "5" for r in runs), runs)
    check(not report("koşu_ozeti.sql", pid, "kaynak"), "Demo verisi kaynak şemasında")
    print(pid, first["kosu_id"], retry["kosu_id"], "5 + 0")

    generated = post("/autokdd/uret", {"tohum": 31415})
    check(len(generated["partiler"]) == 2, "İki üretici partisi bekleniyor")
    for part, result in zip(generated["partiler"], generated["sonuclar"], strict=True):
        runs = report("koşu_ozeti.sql", part["parti_id"])
        check(any(r["kosu_id"] == result["kosu_id"] and r["durum"] == "basarili"
                  and int(r["kalici_satir"]) == len(part["satirlar"]) for r in runs), runs)
        print(part["parti_id"], result["kosu_id"], len(part["satirlar"]))

    invalid = manual("o03-hata")
    invalid["satirlar"][1]["urun_id"] = "demo-urun-001"
    error = post("/autokdd/dogrula", invalid)
    runs = report("koşu_ozeti.sql", invalid["parti_id"])
    check(len(runs) == 1 and runs[0]["durum"] == "hatali", runs)
    row = runs[0]
    check(row["satir_anahtari"] == "b" and row["kosu_id"] == error["kosu_id"]
          and row["kod"] == error["hatalar"][0]["kod"] == "urun_kombinasyon_eslesmiyor", row)
    check(row["kalici_satir"] == row["skor_sayisi"] == row["teklif_sayisi"] == "0", row)
    print(invalid["parti_id"], error["kosu_id"], row["kod"], "0")


if __name__ == "__main__":
    main()
