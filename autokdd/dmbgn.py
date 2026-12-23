"""Load verified DMBGN archive records into the shared demo offer tables."""
import argparse
import json
import os
import re
from pathlib import Path

import psycopg
from autokdd.db import connect as db_connect
from psycopg.types.json import Jsonb

from .elle import read, ROOT

IMPORT_SQL = (ROOT / "sql/sorgular/dmbgn_arsiv_eslesme.sql").read_text(encoding="utf-8")


def import_archive(conn, archive):
    fixture = read("examples/dmbgn_demo_parti.json")
    day = fixture["satirlar"][0]
    run = archive["run"]
    if not re.fullmatch(r"[0-9a-f]{16}", run):
        raise ValueError("Geçersiz DMBGN model koşusu.")
    with conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(8052026)")
        customers = conn.execute("""
            INSERT INTO vtysp.kullanicilar (musteri_id, kaynak, kaynak_kullanici_id)
            SELECT 'dmbgn-' || kimlik, 'dmbgn', kimlik FROM jsonb_array_elements_text(%s) AS a(kimlik)
            ON CONFLICT (kaynak, kaynak_kullanici_id) DO NOTHING
        """, (Jsonb(archive["users"]),)).rowcount
        matched, added, conflicts = conn.execute(IMPORT_SQL, dict(
            scores=Jsonb(archive["scores"]), run=run, source=archive["source"], scored_at=archive["scored_at"],
            cutoff=fixture["teklif_kesimi"], created=fixture["olusturma_zamani"],
            starts=day["gecerlilik_baslangici"], ends=day["gecerlilik_bitisi"],
        )).fetchone()
        if conflicts:
            raise ValueError("Bu model koşusunun daha önce aktarılan arşiv içeriği değişmiş.")
    return dict(kaynak_musteri=len(archive["users"]), yeni_musteri=customers,
                kaynak_skor=len(archive["scores"]), eslesen_skor=matched, yeni_skor=added)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dosya", type=Path, required=True)
    args = parser.parse_args()
    dsn = os.getenv("VTYS_DEMO_DSN")
    if not dsn:
        parser.error("VTYS_DEMO_DSN PostgreSQL bağlantısı gerekli.")
    data = json.loads(args.dosya.read_text(encoding="utf-8-sig"))
    with db_connect(dsn) as conn:
        result = import_archive(conn, data)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
