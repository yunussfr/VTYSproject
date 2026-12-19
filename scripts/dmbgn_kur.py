"""Drive koşusundan yerel DMBGN kaynak dosyalarını, PostgreSQL aktarımını ve model servisini hazırlar."""
import argparse
import hashlib
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA_ROOT = ROOT / "artifacts" / "dmbgn"
RUN = "bebfb57bfab2da18"
SOURCE_REV = "0ffe9f3001240389333d729ef50cb230f72cdc50"
DRIVE_URL = "https://drive.google.com/drive/folders/1FhGqxtz6ZYVibAd4GRibHRFXvhUTycDo"
RAW_BASE = f"https://raw.githubusercontent.com/fengtong-xiao/DMBGN/{SOURCE_REV}"

DATA_HASH = "664496193144557f9260bf68caf3ebf8fe712c4c1800addfc2d1542cb600ba82"
SOURCE_HASHES = {
    "DMBGN.py": "0f59985302e74ec4b3a1bd3c571cdcd5c64ffb024342e43cc2d6faeb3c16bbb5",
    "VoucherGraphNet.py": "c025f1b15df627be91e5be5c23d1f965f73601e5c50d5b39103bdde9a29d4b33",
    "util.py": "080326352e53d0e81983d98722f67e4efd97844a6c986da29095b50f58eba56a",
}
REQUIRED_RUN_HASHES = {
    "dmbgn_best.pt": "b3b5aa99eacff7552f20c98f88c200c6808075c70ca309eb447915067fbcaed7",
    "uvg.pt": "692ff7fa19900c5e4fb3cc26cdd94a03bd9ccc7632186a28f5ced7f8be8a6ea5",
    "uvg_latest.pt": "a56207a4ba7f53ebdd68927b1cdce5c87a04cf332dc4d4b100e0d4c122c3bf10",
    "uvg_history_embeddings.pt": "f0735764f732ae5dee02749f57b61639b6e76298dea447cce42a4098e1e6c2ed",
    "metrikler.json": "0a9b867f04dc6293fca9030134c4210facec22ffbca39151e4c10b180e1c7399",
    "on_isleme.json": "425073ded24f638b43e8436566cfe03730c66dd9016f07bc37ed9b7c7ae80044",
    "test_skorlari.csv": "13e3f27c50230632fc1020f8be003698ea7b56f26ed8667ad10c2b90cc0a255d",
}
OPTIONAL_RUN_HASHES = {
    "dmbgn_latest.pt": "959ae97e2610ac4e4303f24f6ffc50b882bef0c1c4ebe9a8b7b993e3b89bfa3b",
}


def sha256_file(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def download_verified(destination, url, expected_hash, timeout=120):
    """Eksik dosyayı indirir, atomik olarak kaydeder ve SHA-256 özetini doğrular."""
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_file():
        actual = sha256_file(destination)
        if actual != expected_hash:
            raise ValueError(f"Mevcut dosyanın SHA-256 özeti uyuşmuyor: {destination}")
        return False

    temporary = destination.with_name(destination.name + ".part")
    request = Request(url, headers={"User-Agent": "VTYS-DMBGN-Setup"})
    try:
        with urlopen(request, timeout=timeout) as response, temporary.open("wb") as target:
            shutil.copyfileobj(response, target)
        actual = sha256_file(temporary)
        if actual != expected_hash:
            raise ValueError(f"İndirilen dosyanın SHA-256 özeti uyuşmuyor: {url}")
        temporary.replace(destination)
    finally:
        if temporary.exists():
            temporary.unlink()
    return True


def verify_run_files(data_root, run=RUN):
    """Drive'dan indirilen koşu dosyalarının varlığını ve SHA-256 özetlerini doğrular."""
    run_dir = Path(data_root) / "dmbgn_runs" / run
    missing = [name for name in REQUIRED_RUN_HASHES if not (run_dir / name).is_file()]
    if missing:
        raise FileNotFoundError(
            f"Drive koşu dosyaları eksik ({run_dir}): {', '.join(missing)}.\n"
            f"Drive klasöründeki 8 koşu dosyasını {run_dir} içine kopyalayın:\n{DRIVE_URL}"
        )
    for name, expected in REQUIRED_RUN_HASHES.items():
        if sha256_file(run_dir / name) != expected:
            raise ValueError(f"Koşu dosyasının SHA-256 özeti uyuşmuyor: {run_dir / name}")
    for name, expected in OPTIONAL_RUN_HASHES.items():
        candidate = run_dir / name
        if candidate.is_file() and sha256_file(candidate) != expected:
            raise ValueError(f"Koşu dosyasının SHA-256 özeti uyuşmuyor: {candidate}")
    return run_dir


def ensure_upstream_files(data_root, fetcher=download_verified):
    """kdd_data.pkl.zip ile DMBGN kaynak dosyalarını indirip doğrular."""
    data_root = Path(data_root)
    downloaded = []
    targets = [
        (data_root / "kdd_data.pkl.zip", f"{RAW_BASE}/data/kdd_data.pkl.zip", DATA_HASH),
        *[
            (data_root / "source" / SOURCE_REV / name, f"{RAW_BASE}/models/{name}", digest)
            for name, digest in SOURCE_HASHES.items()
        ],
    ]
    for path, url, expected in targets:
        if fetcher(path, url, expected):
            downloaded.append(path)
    return downloaded


def _compose_run(data_root, *args, mount_scripts=False, capture_stdout=False):
    volumes = ["-v", f"{Path(data_root).resolve()}:/model-data:ro"]
    if mount_scripts:
        volumes += ["-v", f"{(ROOT / 'scripts').resolve()}:/work/scripts:ro"]
    command = ["docker", "compose", "run", "--rm", "-T", "--no-deps", *volumes, "app", *args]
    return subprocess.run(
        command,
        cwd=ROOT,
        check=True,
        stdout=subprocess.PIPE if capture_stdout else None,
    )


def ensure_archive_json(data_root, run=RUN, regenerate=False):
    """dmbgn_postgresql.json dosyasını Compose içindeki app imajıyla üretir."""
    output = Path(data_root) / "dmbgn_runs" / run / "dmbgn_postgresql.json"
    if output.is_file() and not regenerate:
        print(f"[hazır] Arşiv JSON zaten var: {output}")
        return output
    print(f"[üretiliyor] {output} ...")
    completed = _compose_run(
        data_root,
        "python", "-B", "/work/scripts/dmbgn_archive.py",
        "--root", "/model-data", "--run", run, "--output", "-",
        mount_scripts=True,
        capture_stdout=True,
    )
    temporary = output.with_name(output.name + ".part")
    try:
        temporary.write_bytes(completed.stdout)
        temporary.replace(output)
    finally:
        if temporary.exists():
            temporary.unlink()
    print(f"[tamam] Arşiv JSON üretildi: {output}")
    return output


def import_to_postgres(data_root, run=RUN):
    """Müşteri/skor arşivini ve ham kaynak tablolarını PostgreSQL'e aktarır."""
    print("[aktarılıyor] autokdd.dmbgn (arşiv müşterileri ve doğrulanmış skorlar) ...")
    _compose_run(
        data_root,
        "python", "-m", "autokdd.dmbgn",
        "--dosya", f"/model-data/dmbgn_runs/{run}/dmbgn_postgresql.json",
    )
    print("[aktarılıyor] autokdd.dmbgn_kaynak (ham kaynak oturum, davranış, ürün ve profiller) ...")
    _compose_run(
        data_root,
        "python", "-m", "autokdd.dmbgn_kaynak",
        "--dosya", "/model-data/kdd_data.pkl.zip",
    )


def ensure_model_service(force_restart=False):
    """dmbgn-model servisi sağlıklı değilse (veya istenirse) başlatır/yeniler."""
    probe = subprocess.run(
        ["docker", "compose", "ps", "--status", "running", "--services", "dmbgn-model"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    running = "dmbgn-model" in probe.stdout.splitlines()
    if running and not force_restart:
        health = subprocess.run(
            ["docker", "compose", "exec", "-T", "dmbgn-model",
             "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8040/durum', timeout=2)"],
            cwd=ROOT,
            capture_output=True,
            check=False,
        )
        if health.returncode == 0:
            print("[hazır] dmbgn-model servisi zaten çalışıyor ve sağlıklı.")
            return
    print("[başlatılıyor] dmbgn-model servisi ...")
    subprocess.run(["docker", "compose", "up", "-d", "--force-recreate", "dmbgn-model"], cwd=ROOT, check=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_DATA_ROOT, help="artifacts/dmbgn dizini")
    parser.add_argument("--run", default=RUN, help="16 haneli DMBGN koşu kimliği")
    parser.add_argument("--sadece-dosyalar", action="store_true",
                        help="Yalnız yerel dosyaları doğrula ve indir; Docker/PostgreSQL adımlarını atla")
    parser.add_argument("--yeniden-uret", action="store_true",
                        help="dmbgn_postgresql.json mevcut olsa bile yeniden üret")
    parser.add_argument("--yeniden-baslat", action="store_true",
                        help="dmbgn-model servisini sağlıklı olsa bile yeniden başlat")
    parser.add_argument("--servis-atla", action="store_true",
                        help="dmbgn-model servisini başlatma/yenileme adımını atla")
    args = parser.parse_args(argv)

    print(f"1/5 Drive koşu dosyaları doğrulanıyor ({args.root / 'dmbgn_runs' / args.run}) ...")
    verify_run_files(args.root, args.run)
    print("2/5 DMBGN kaynak dosyaları ve veri arşivi hazırlanıyor ...")
    downloaded = ensure_upstream_files(args.root)
    if downloaded:
        for path in downloaded:
            print(f"  [indirildi] {path}")
    else:
        print("  [hazır] kdd_data.pkl.zip ve 3 DMBGN kaynak dosyası doğrulandı.")

    if args.sadece_dosyalar:
        print("Yerel dosyalar hazır.")
        return 0

    print("3/5 dmbgn_postgresql.json hazırlanıyor ...")
    ensure_archive_json(args.root, args.run, regenerate=args.yeniden_uret)
    print("4/5 PostgreSQL aktarımı çalıştırılıyor ...")
    import_to_postgres(args.root, args.run)
    if not args.servis_atla:
        print("5/5 dmbgn-model servisi kontrol ediliyor ...")
        ensure_model_service(force_restart=args.yeniden_baslat)
    print("DMBGN kurulumu tamamlandı. Durum: http://127.0.0.1:8030/dmbgn/durum")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (FileNotFoundError, ValueError) as exc:
        print(f"HATA: {exc}", file=sys.stderr)
        raise SystemExit(1)
