"""Submit a demo batch file or replay its immutable stored input."""
import argparse
import logging
import json
import os
from pathlib import Path
import sys

import psycopg
from autokdd.db import connect as db_connect
from .queries import query, trace

from .demo import BatchConflict, process


def replay(dsn, pid):
    with db_connect(dsn) as conn:
        row = query(conn, "girdi_oku", "SELECT girdi FROM vtysp.veri_partileri WHERE parti_id=%s", (pid,)).fetchone()
    if not row or row[0] is None:
        raise ValueError("Girdi bulunamadı. Önce --dosya ile özgün JSON partisini kaydedin.")
    return row[0]


def main():
    parser = argparse.ArgumentParser(description="AutoKDD demo aktarımı")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--parti", help="Kayıtlı parti kimliği")
    group.add_argument("--dosya", type=Path, help="AutoKDD v1 JSON dosyası")
    args = parser.parse_args()
    dsn = os.getenv("VTYS_DEMO_DSN")
    if not dsn:
        parser.error("VTYS_DEMO_DSN PostgreSQL bağlantısı gerekli.")
    try:
        if args.dosya:
            batch = json.loads(args.dosya.read_text(encoding="utf-8-sig"))
        else:
            batch = replay(dsn, args.parti)
        if not isinstance(batch, dict):
            raise ValueError("JSON nesnesi bekleniyor.")
        result = process([batch], dsn)[0]
    except BatchConflict as exc:
        result = exc.result
    except (ValueError, OSError, psycopg.Error) as exc:
        message = "PostgreSQL bağlantısı veya şema hatası." if isinstance(exc, psycopg.Error) else str(exc)
        print(message, file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("kaydedildi") else 1


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    with trace():
        sys.exit(main())
