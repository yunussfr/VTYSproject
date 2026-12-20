"""Geçici küme teklifi: kayıtlı, kişi-kupon bazında son model skorları."""
from datetime import datetime, timezone
import json
from pathlib import Path
from uuid import uuid4

import psycopg
from jsonschema import Draft202012Validator, FormatChecker
from psycopg.rows import dict_row

SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "contracts/kume-teklif-v1.schema.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


def accepted_cluster_offers(dsn):
    if not dsn:
        raise ValueError("Küme teklifleri için PostgreSQL bağlantısı gerekli.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        return conn.execute("""
            SELECT t.teklif_id::text, t.cluster_id, m.segment_adi AS kume_adi, t.kupon_id,
                   u.ad AS urun_adi, k.indirim_tutari::text, k.minimum_sepet_tutari::text,
                   c.para_birimi, t.ortalama_skor::float, t.skorlanan_kisi_sayisi,
                   t.kume_uye_sayisi, t.yontem, t.gecerlilik_bitisi::text, t.karar_zamani::text,
                   coalesce(d.onaylayan_sayisi, 0)::int AS onaylayan_sayisi,
                   coalesce(d.reddeden_sayisi, 0)::int AS reddeden_sayisi
            FROM vtysp.kume_teklifleri t
            JOIN vtysp.musteri_kumeleri m USING (cluster_id)
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            LEFT JOIN LATERAL (
                SELECT count(*) FILTER (WHERE karar = 'kabul') AS onaylayan_sayisi,
                       count(*) FILTER (WHERE karar = 'ret') AS reddeden_sayisi
                FROM vtysp.kume_teklif_kararlari
                WHERE kume_teklif_id = t.teklif_id
            ) d ON true
            WHERE t.karar = 'kabul'
            ORDER BY t.karar_zamani DESC, t.teklif_id DESC LIMIT 100
        """).fetchall()


def cluster_offer(dsn, payload):
    if not VALIDATOR.is_valid(payload):
        raise ValueError("Küme teklif isteği sözleşmeye uymuyor.")
    if not dsn:
        raise ValueError("Küme teklifleri için PostgreSQL bağlantısı gerekli.")
    if payload["islem"] in ("kabul", "ret"):
        with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
            offer = conn.execute("SELECT * FROM vtysp.kume_teklifleri WHERE teklif_id=%s FOR UPDATE", (payload["teklif_id"],)).fetchone()
            if not offer:
                raise ValueError("Küme teklifi bulunamadı.")
            if offer["karar"] and offer["karar"] != payload["islem"]:
                raise ValueError("Küme teklifi daha önce karara bağlandı.")
            if not offer["karar"]:
                if payload["islem"] == "kabul":
                    eligible = conn.execute("""
                        SELECT 1 FROM vtysp.kuponlar q JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                        JOIN vtysp.kampanyalar c USING (kampanya_id)
                        WHERE q.kupon_id=%s AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                        FOR SHARE OF q, k, c
                    """, (offer["kupon_id"],)).fetchone()
                    if not eligible:
                        raise ValueError("Kupon artık uygun değil; yeni teklif oluşturun.")
                conn.execute("UPDATE vtysp.kume_teklifleri SET karar=%s, karar_zamani=now() WHERE teklif_id=%s", (payload["islem"], offer["teklif_id"]))
            return {"teklif_id": str(offer["teklif_id"]), "karar": payload["islem"], "kaydedildi": True}
    cluster = payload.get("kume")
    product = payload.get("urun")
    selections = payload.get("kuponlar")
    coupons = [item["kupon_id"] for item in selections]
    cutoff = payload.get("teklif_kesimi")
    if len(set(coupons)) != len(coupons):
        raise ValueError("Geçersiz küme veya kupon seçimi.")
    parsed = datetime.fromisoformat(cutoff)
    if parsed.tzinfo is None:
        raise ValueError("Teklif zamanı saat dilimi içermeli.")
    periods = {item["kupon_id"]: (datetime.fromisoformat(item["gecerlilik_baslangici"]),
               datetime.fromisoformat(item["gecerlilik_bitisi"])) for item in selections}
    if any(not (start <= parsed < end) for start, end in periods.values()):
        raise ValueError("Teklif günü tüm kuponların geçerlilik aralığında olmalı.")
    if payload["islem"] == "tanimla":
        now = datetime.now(timezone.utc)
        if any(end <= now for _, end in periods.values()):
            raise ValueError("Geçerlilik süresi bitmiş kupon kümeye tanımlanamaz.")
        with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
            members = conn.execute(
                "SELECT count(*) AS sayi FROM vtysp.kullanicilar WHERE vtysp.musteri_kumesi(musteri_id)=%s",
                (cluster,),
            ).fetchone()["sayi"]
            created = []
            for cid in coupons:
                terms = conn.execute("""
                    SELECT q.kombinasyon_id, k.indirim_tutari::text, k.minimum_sepet_tutari::text,
                           c.para_birimi, u.ad AS urun_adi
                    FROM vtysp.kuponlar q JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    JOIN vtysp.kampanyalar c USING (kampanya_id)
                    JOIN vtysp.urun_kombinasyonlari uk USING (kombinasyon_id)
                    JOIN vtysp.urunler u USING (urun_id)
                    WHERE q.kupon_id=%s AND u.urun_id=%s AND q.atanabilir AND c.aktif
                      AND c.butce >= k.indirim_tutari FOR SHARE OF q, k, c
                """, (cid, product)).fetchone()
                if not terms:
                    raise ValueError("Seçilen kuponlardan biri bu ürün için uygun değil.")
                duplicate = conn.execute("""
                    SELECT 1 FROM vtysp.kume_teklifleri
                    WHERE cluster_id=%s AND urun_id=%s AND kupon_id=%s
                      AND karar='kabul' AND gecerlilik_bitisi > now()
                    LIMIT 1
                """, (cluster, product, cid)).fetchone()
                if duplicate:
                    raise ValueError("Seçtiğiniz kuponlardan biri bu küme için zaten aktif olarak tanımlı.")
                start, end = periods[cid]
                tid = str(uuid4())
                conn.execute("""
                    INSERT INTO vtysp.kume_teklifleri (
                        teklif_id, cluster_id, urun_id, kombinasyon_id, kupon_id,
                        teklif_kesimi, gecerlilik_baslangici, gecerlilik_bitisi, ortalama_skor,
                        skorlanan_kisi_sayisi, kume_uye_sayisi, yontem, karar, karar_zamani
                    )
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,0,0,%s,'elle_kume_tanimi_v1','kabul',now())
                """, (tid, cluster, product, terms["kombinasyon_id"], cid, parsed, start, end, members))
                created.append(dict(teklif_id=tid, kume=cluster, urun_id=product, kupon_id=cid,
                                    **terms, gecerlilik_baslangici=start.isoformat(),
                                    gecerlilik_bitisi=end.isoformat()))
        return {
            "kume": cluster,
            "uye_sayisi": members,
            "tanimlanan": len(created),
            "teklifler": created,
            "mesaj": f"{len(created)} kupon seçilen kümeye tanımlandı. Kümedeki müşteriler hesaplarında görüp onaylayabilir veya reddedebilir.",
        }
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        members = conn.execute("SELECT count(*) AS sayi FROM vtysp.musteri_uzay_koordinatlari WHERE cluster_id=%s", (cluster,)).fetchone()["sayi"]
        rows = conn.execute("""
            WITH scores AS (
              SELECT DISTINCT ON (r.musteri_id, r.kupon_id)
                r.musteri_id, r.kupon_id, s.skor
              FROM vtysp.musteri_uzay_koordinatlari z
              JOIN vtysp.parti_satirlari r USING (musteri_id)
              JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
              JOIN vtysp.veri_partileri p USING (parti_id)
              JOIN vtysp.autokdd_kosulari a ON a.parti_id=r.parti_id AND a.kosu_id=r.kosu_id
              JOIN vtysp.kuponlar q ON q.kupon_id=r.kupon_id AND q.kombinasyon_id=r.kombinasyon_id
              JOIN vtysp.kombinasyonlar k ON k.kombinasyon_id=q.kombinasyon_id
              JOIN vtysp.kampanyalar c USING (kampanya_id)
              JOIN vtysp.urun_kombinasyonlari u ON u.urun_id=r.urun_id AND u.kombinasyon_id=r.kombinasyon_id
              WHERE z.cluster_id=%s AND r.urun_id=%s AND r.kupon_id=ANY(%s)
                AND p.kaynak='dmbgn' AND a.durum='basarili'
                AND s.tur IN ('hazir_dmbgn','sabit_dmbgn') AND s.skor_zamani <= %s
                AND (s.veri_kesimi IS NULL OR s.veri_kesimi <= %s)
                AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                AND NOT EXISTS (SELECT 1 FROM vtysp.atamalar x JOIN vtysp.teklifler t USING (teklif_id)
                    JOIN vtysp.skorlar xs USING (skor_id) JOIN vtysp.parti_satirlari xr USING (parti_id, satir_anahtari)
                    WHERE xr.musteri_id=r.musteri_id AND xr.kupon_id=r.kupon_id)
              ORDER BY r.musteri_id, r.kupon_id, s.kaynak_toplama_sirasi DESC NULLS LAST,
                s.skor_zamani DESC, (p.parti_id LIKE 'dmbgn-arsiv-%%') DESC, s.skor_id
            )
            SELECT kupon_id, count(*) AS kisi_sayisi, avg(skor)::float AS ortalama
            FROM scores GROUP BY kupon_id ORDER BY avg(skor) DESC, kupon_id
        """, (cluster, product, coupons, parsed, parsed)).fetchall()
        offer = None
        if rows:
            best = rows[0]
            terms = conn.execute("""
                SELECT q.kombinasyon_id, k.indirim_tutari::text, k.minimum_sepet_tutari::text,
                       c.para_birimi, u.ad AS urun_adi
                FROM vtysp.kuponlar q JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                JOIN vtysp.urun_kombinasyonlari uk USING (kombinasyon_id)
                JOIN vtysp.urunler u USING (urun_id)
                WHERE q.kupon_id=%s AND u.urun_id=%s AND q.atanabilir AND c.aktif
                  AND c.butce >= k.indirim_tutari FOR SHARE OF q, k, c
            """, (best["kupon_id"], product)).fetchone()
            if not terms:
                raise ValueError("Kupon artık uygun değil; yeni teklif oluşturun.")
            start, end = periods[best["kupon_id"]]
            offer = dict(teklif_id=str(uuid4()), kume=cluster, urun_id=product, kupon_id=best["kupon_id"],
                         **terms, skor=best["ortalama"], kisi_sayisi=best["kisi_sayisi"],
                         gecerlilik_baslangici=start.isoformat(), gecerlilik_bitisi=end.isoformat())
            conn.execute("""
                INSERT INTO vtysp.kume_teklifleri (teklif_id, cluster_id, urun_id, kombinasyon_id, kupon_id,
                    teklif_kesimi, gecerlilik_baslangici, gecerlilik_bitisi, ortalama_skor,
                    skorlanan_kisi_sayisi, kume_uye_sayisi, yontem)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'kayitli_skor_ortalamasi_v1')
            """, (offer["teklif_id"], cluster, product, terms["kombinasyon_id"], best["kupon_id"],
                    parsed, start, end, best["ortalama"], best["kisi_sayisi"], members))
    return {"kume": cluster, "uye_sayisi": members, "adaylar": rows, "teklif": offer}
