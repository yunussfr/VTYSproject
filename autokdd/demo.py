"""Shared demo import. A generated history and its current batch commit together."""
import json
import re
from datetime import datetime
from hashlib import sha256
from uuid import uuid4

import psycopg
from .queries import query
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .elle import validate
from .katalog import validation_catalog


class BatchConflict(ValueError):
    def __init__(self, result):
        super().__init__("Parti kimliği farklı içerikle kayıtlı.")
        self.result = result


def model_score(conn, row, cutoff):
    with conn.cursor(row_factory=dict_row) as cursor:
        return query(cursor, "aday_model_skoru", """
            SELECT s.skor, s.tur, s.skor_hedefi, s.skor_kaynagi, s.model_kosu_id AS kosu_id,
                   s.skor_zamani, s.veri_kesimi, s.kaynak_toplama_sirasi, r.kaynak_oturum_id
            FROM vtysp.parti_satirlari r JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
            JOIN vtysp.veri_partileri p USING (parti_id)
            JOIN vtysp.autokdd_kosulari a USING (parti_id, kosu_id)
            WHERE p.kaynak='dmbgn' AND a.durum='basarili' AND s.tur IN ('hazir_dmbgn','sabit_dmbgn')
              AND r.musteri_id=%(musteri_id)s AND r.urun_id=%(urun_id)s
              AND r.kupon_id=%(kupon_id)s AND r.kombinasyon_id=%(kombinasyon_id)s
              AND s.skor_zamani <= %(cutoff)s
              AND (s.veri_kesimi IS NULL OR s.veri_kesimi <= %(cutoff)s)
            ORDER BY s.kaynak_toplama_sirasi DESC NULLS LAST, s.skor_zamani DESC,
                     (p.parti_id LIKE 'dmbgn-arsiv-%%') DESC, s.skor_id
            LIMIT 1
        """, {**row, "cutoff": cutoff}).fetchone()


def register(conn, batch, result):
    pid = batch["parti_id"]
    run = result["kosu_id"]
    rows = batch.get("satirlar")
    result["satir_sayisi"] = len(rows) if isinstance(rows, list) else 0
    digest = sha256(json.dumps(batch, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    meta = batch.get("uretici", {})
    query(conn, "parti_ekle", """
        INSERT INTO vtysp.veri_partileri
            (parti_id, sozlesme_surumu, kaynak, icerik_sha256, olusturma_zamani,
             teklif_kesimi, tohum, uretici_surumu, girdi)
        VALUES (%s,1,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (parti_id) DO NOTHING
    """, (pid, batch["kaynak"], digest, batch["olusturma_zamani"],
          batch.get("teklif_kesimi", batch["olusturma_zamani"]), meta.get("tohum"), meta.get("surum"), Jsonb(batch)))
    stored = query(conn, "parti_kilitle", """
        SELECT icerik_sha256 FROM vtysp.veri_partileri WHERE parti_id=%s FOR UPDATE
    """, (pid,)).fetchone()
    if stored[0] != digest:
        fail(result, {}, "parti_id", "parti_icerigi_degisti", "Parti kimliği farklı içerikle kayıtlı.")
        result.update(aktarilan=0, kaydedildi=False)
        raise BatchConflict(result)
    query(conn, "girdi_sakla", "UPDATE vtysp.veri_partileri SET girdi=%s WHERE parti_id=%s AND girdi IS NULL",
                 (Jsonb(batch), pid))
    query(conn, "kosu_ac", """
        INSERT INTO vtysp.autokdd_kosulari (kosu_id, parti_id, durum, satir_sayisi)
        VALUES (%s,%s,'suruyor',%s)
    """, (run, pid, result["satir_sayisi"]))


def save(conn, batch, result, live_scores=None):
    pid, run = batch["parti_id"], result["kosu_id"]
    for row in batch["satirlar"]:
        source = row.get("dmbgn_esleme", {})
        customer = row["musteri_id"]
        if not query(conn, "musteri_bul", "SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s", (customer,)).fetchone():
            if batch["kaynak"] == "dmbgn" or not re.fullmatch(r"[a-zA-Z0-9_-]+", customer):
                fail(result, row, "musteri_id", "bilinmeyen_musteri", "Müşteri tanımlı değil.")
                continue
            query(conn, "musteri_ekle", "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                         (customer,))
        match = query(conn, "katalog_dogrula", """
            SELECT 1 FROM vtysp.urun_kombinasyonlari u
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            JOIN vtysp.kuponlar q USING (kombinasyon_id)
            JOIN vtysp.kullanicilar m ON m.musteri_id=%(musteri_id)s
            WHERE u.urun_id=%(urun_id)s AND k.kombinasyon_id=%(kombinasyon_id)s
              AND q.kupon_id=%(kupon_id)s AND q.atanabilir AND c.kampanya_id=%(kampanya_id)s
              AND k.indirim_tutari=%(indirim_tutari)s::numeric
              AND k.minimum_sepet_tutari=%(minimum_sepet_tutari)s::numeric
              AND c.para_birimi=%(para_birimi)s
              AND (NOT %(archive)s OR (m.kaynak='dmbgn' AND m.kaynak_kullanici_id=%(user)s
                   AND q.kaynak_kupon_id=%(coupon)s AND c.kaynak_kampanya_id=%(campaign)s))
            FOR SHARE OF c,k,q,u,m
        """, dict(row, archive=bool(source), user=source.get("kaynak_kullanici_id"),
                  coupon=source.get("kaynak_kupon_id"), campaign=source.get("kaynak_kampanya_id"))).fetchone()
        if not match:
            fail(result, row, "kupon_id", "katalog_uyusmazligi", "Güncel katalog ile eşleşmeyen aday.")
            continue
        score = row.get("skor_bilgisi")
        source_session = source.get("kaynak_oturum_id")
        if live_scores is not None:
            score = live_scores.get(row["satir_anahtari"])
            if not score:
                fail(result, row, "skor_bilgisi", "model_skoru_yok", "Doğrulanmış model skoru bulunamadı.")
                continue
            source_session = score["kaynak_oturum_id"]
        elif batch["kaynak"] == "elle":
            archived = model_score(conn, row, batch.get("teklif_kesimi", batch["olusturma_zamani"]))
            if archived:
                score = archived
                source_session = archived["kaynak_oturum_id"]
        added = query(conn, "satir_aktar", """
            INSERT INTO vtysp.parti_satirlari
                (parti_id, satir_anahtari, kosu_id, musteri_id, urun_id, kombinasyon_id,
                 kupon_id, gecerlilik_baslangici, gecerlilik_bitisi, kaynak_oturum_id)
            VALUES (%(pid)s,%(satir_anahtari)s,%(run)s,%(musteri_id)s,%(urun_id)s,
                    %(kombinasyon_id)s,%(kupon_id)s,%(gecerlilik_baslangici)s,%(gecerlilik_bitisi)s,%(session)s)
            ON CONFLICT (parti_id,satir_anahtari) DO NOTHING
        """, dict(row, pid=pid, run=run, session=source_session))
        if added.rowcount and score:
            if score.get("vitrin_girdisi"):
                conn.execute("""
                    INSERT INTO vtysp.vitrin_model_girdileri (parti_id,musteri_id,oturum_id,veri_kesimi,girdi)
                    VALUES (%s,%s,%s,%s,%s)
                """, (pid, row["musteri_id"], score["oturum_id"], score["veri_kesimi"], Jsonb(score["vitrin_girdisi"])))
            query(conn, "skor_aktar", """
                INSERT INTO vtysp.skorlar
                    (skor_id, parti_id, satir_anahtari, skor, tur, skor_hedefi,
                     skor_kaynagi, model_kosu_id, skor_zamani, veri_kesimi, kaynak_toplama_sirasi)
                VALUES (%(id)s,%(pid)s,%(key)s,%(skor)s,%(tur)s,%(skor_hedefi)s,
                        %(skor_kaynagi)s,%(kosu_id)s,%(skor_zamani)s,%(cut)s,%(seq)s)
            """, dict(score, id=uuid4().hex, pid=pid, key=row["satir_anahtari"],
                     cut=score.get("veri_kesimi"), seq=score.get("kaynak_toplama_sirasi")))
    count = query(conn, "aktarilan_say", """
        SELECT count(*) FROM vtysp.parti_satirlari WHERE parti_id=%s AND kosu_id=%s
    """, (pid, run)).fetchone()[0]
    query(conn, "kosu_bitir", """
        UPDATE vtysp.autokdd_kosulari SET durum='basarili', bitis=clock_timestamp(), aktarilan=%s
        WHERE kosu_id=%s
    """, (count, run))
    result.update(aktarilan=count, kaydedildi=True)
    if batch["kaynak"] == "elle":
        with conn.cursor(row_factory=dict_row) as cursor:
            result["aday_skorlari"] = query(cursor, "kaydedilen_aday_skorlari", """
                SELECT r.satir_anahtari, s.skor::float8, s.tur
                FROM vtysp.parti_satirlari r LEFT JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
                WHERE r.parti_id=%s ORDER BY r.satir_anahtari
            """, (pid,)).fetchall()


def fail(result, row, field, code, message):
    result["durum"] = "hatali"
    result["hatalar"].append(dict(satir_anahtari=row.get("satir_anahtari"), alan=field,
                                  kod=code, mesaj=message))


class InvalidGroup(Exception):
    pass


def process(batches, dsn=None, live_scores=None):
    if not dsn:
        return [validate(batch) for batch in batches]
    try:
        with psycopg.connect(dsn, connect_timeout=4) as conn, conn.transaction():
            catalog = validation_catalog(conn, {
                row["urun_id"] for batch in batches if isinstance(batch, dict) and isinstance(batch.get("satirlar"), list)
                for row in batch["satirlar"] if isinstance(row, dict) and isinstance(row.get("urun_id"), str)
            })
            results = [validate(batch, catalog) for batch in batches]
            persist(conn, batches, results, live_scores)
    except BatchConflict as exc:
        # The group rolled back. Record just the failed retry against the original batch.
        result = exc.result
        with psycopg.connect(dsn, connect_timeout=4) as conn:
            query(conn, "cakisma_kosusu", """
                INSERT INTO vtysp.autokdd_kosulari
                  (kosu_id,parti_id,durum,bitis,satir_sayisi,hata_ozeti)
                VALUES (%(kosu_id)s,%(parti_id)s,'hatali',clock_timestamp(),
                        %(satir_sayisi)s,'parti_icerigi_degisti')
            """, result)
            query(conn, "cakisma_hatasi", """
                INSERT INTO vtysp.hatalar (kosu_id,alan,kod,mesaj)
                VALUES (%s,'parti_id','parti_icerigi_degisti',%s)
            """, (result["kosu_id"], str(exc)))
        raise
    return results


def persist(conn, batches, results, live_scores=None):
    registered = set()
    for batch, result in zip(batches, results):
        try:
            with conn.transaction():
                if (batch.get("veri_alani") != "vtysp" or not isinstance(batch.get("parti_id"), str)
                        or not isinstance(batch.get("uretici", {}), dict)):
                    raise ValueError
                datetime.fromisoformat(batch["olusturma_zamani"])
                json.dumps(batch, allow_nan=False)
                register(conn, batch, result)
            registered.add(result["kosu_id"])
        except BatchConflict:
            raise
        except (KeyError, ValueError, TypeError, psycopg.DataError, psycopg.IntegrityError):
            if not result["hatalar"]:
                fail(result, {}, "parti", "gecersiz_baslik", "Parti başlığı geçersiz.")
            query(conn, "baslik_hatasi", "INSERT INTO vtysp.gecersiz_girdiler (kosu_id,girdi,hatalar) VALUES (%s,%s,%s)",
                         (result["kosu_id"], json.dumps(batch), Jsonb(result["hatalar"])))
    try:
        with conn.transaction():
            if any(r["hatalar"] for r in results):
                raise InvalidGroup
            for batch, result in zip(batches, results):
                save(conn, batch, result, None if live_scores is None else live_scores.get(batch["parti_id"], {}))
            if any(r["hatalar"] for r in results):
                raise InvalidGroup
    except (InvalidGroup, psycopg.DataError, psycopg.IntegrityError) as exc:
        for result in results:
            if result["kosu_id"] not in registered:
                continue
            if not result["hatalar"]:
                code = "grup_iptal" if isinstance(exc, InvalidGroup) else "aktarim_hatasi"
                fail(result, {}, "parti", code, "Aktarım geri alındı.")
            result.update(kaydedildi=False, aktarilan=0)
            result.pop("aday_skorlari", None)
            for error in result["hatalar"]:
                query(conn, "satir_hatasi", """
                    INSERT INTO vtysp.hatalar (kosu_id,satir_anahtari,alan,kod,mesaj)
                    VALUES (%(kosu_id)s,%(satir_anahtari)s,%(alan)s,%(kod)s,%(mesaj)s)
                """, dict(error, kosu_id=result["kosu_id"]))
            query(conn, "kosu_reddet", """
                UPDATE vtysp.autokdd_kosulari SET durum='hatali', bitis=clock_timestamp(), hata_ozeti=%s
                WHERE kosu_id=%s
            """, (result["hatalar"][0]["kod"], result["kosu_id"]))
