"""Shared demo import. A generated history and its current batch commit together."""
import json
from hashlib import sha256
from uuid import uuid4

import psycopg

from .elle import validate


class BatchConflict(ValueError):
    pass


def save(conn, batch, result):
    pid = batch["parti_id"]
    run = result["kosu_id"]
    digest = sha256(json.dumps(batch, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    meta = batch.get("uretici", {})
    conn.execute("""
        INSERT INTO demo.veri_partileri
            (parti_id, sozlesme_surumu, kaynak, icerik_sha256, olusturma_zamani,
             teklif_kesimi, tohum, uretici_surumu)
        VALUES (%s,1,%s,%s,%s,%s,%s,%s) ON CONFLICT (parti_id) DO NOTHING
    """, (pid, batch["kaynak"], digest, batch["olusturma_zamani"],
          batch.get("teklif_kesimi"), meta.get("tohum"), meta.get("surum")))
    stored = conn.execute("""
        SELECT icerik_sha256 FROM demo.veri_partileri WHERE parti_id=%s FOR UPDATE
    """, (pid,)).fetchone()
    if stored[0] != digest:
        raise BatchConflict(pid)
    rows = batch["satirlar"]
    conn.execute("""
        INSERT INTO demo.autokdd_kosulari (kosu_id, parti_id, durum, satir_sayisi)
        VALUES (%s,%s,'suruyor',%s)
    """, (run, pid, len(rows)))
    for row in rows:
        conn.execute("INSERT INTO demo.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                     (row["musteri_id"],))
        added = conn.execute("""
            INSERT INTO demo.parti_satirlari
                (parti_id, satir_anahtari, kosu_id, musteri_id, urun_id, kombinasyon_id,
                 kupon_id, gecerlilik_baslangici, gecerlilik_bitisi)
            VALUES (%(pid)s,%(satir_anahtari)s,%(run)s,%(musteri_id)s,%(urun_id)s,
                    %(kombinasyon_id)s,%(kupon_id)s,%(gecerlilik_baslangici)s,%(gecerlilik_bitisi)s)
            ON CONFLICT (parti_id,satir_anahtari) DO NOTHING
        """, dict(row, pid=pid, run=run))
        score = row.get("skor_bilgisi")
        if added.rowcount and score:
            conn.execute("""
                INSERT INTO demo.skorlar
                    (skor_id, parti_id, satir_anahtari, skor, tur, skor_hedefi,
                     skor_kaynagi, model_kosu_id, skor_zamani)
                VALUES (%(id)s,%(pid)s,%(key)s,%(skor)s,%(tur)s,%(skor_hedefi)s,
                        %(skor_kaynagi)s,%(kosu_id)s,%(skor_zamani)s)
            """, dict(score, id=uuid4().hex, pid=pid, key=row["satir_anahtari"]))
    count = conn.execute("""
        SELECT count(*) FROM demo.parti_satirlari WHERE parti_id=%s AND kosu_id=%s
    """, (pid, run)).fetchone()[0]
    conn.execute("""
        UPDATE demo.autokdd_kosulari SET durum='basarili', bitis=clock_timestamp(), aktarilan=%s
        WHERE kosu_id=%s
    """, (count, run))
    result.update(aktarilan=count, kaydedildi=True)


def process(batches, dsn=None):
    results = [validate(batch) for batch in batches]
    if dsn and all(r["durum"] == "dogrulandi" for r in results):
        with psycopg.connect(dsn, connect_timeout=4) as conn:
            for batch, result in zip(batches, results):
                save(conn, batch, result)
    return results
