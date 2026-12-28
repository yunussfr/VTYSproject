"""Geçici küme teklifi: kayıtlı, kişi-kupon bazında son model skorları."""
from datetime import datetime, timezone
import json
from pathlib import Path
from uuid import uuid4

from autokdd.db import connect as db_connect
from jsonschema import Draft202012Validator, FormatChecker
from psycopg.rows import dict_row

SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "contracts/kume-teklif-v1.schema.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())
HISTORY = (Path(__file__).resolve().parents[1] / "sql/sorgular/kupon_gecmisi.sql").read_text(encoding="utf-8")
ACCEPTANCE_RANKING = (Path(__file__).resolve().parents[1] / "sql/sorgular/kupon_kabul_siralamasi.sql").read_text(encoding="utf-8")


def cluster_scores(conn, cluster, cutoff, product="", coupons=None, limit=None, *, excluded_product=""):
    return conn.execute("""
        WITH son_skorlar AS (
            SELECT DISTINCT ON (r.musteri_id, r.urun_id, r.kupon_id)
                   r.urun_id, r.kupon_id, r.musteri_id, s.skor
            FROM vtysp.parti_satirlari r
            JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
            JOIN vtysp.autokdd_kosulari a USING (parti_id, kosu_id)
            WHERE vtysp.musteri_kumesi(r.musteri_id)=%(cluster)s
              AND (%(product)s='' OR r.urun_id=%(product)s)
              AND r.urun_id<>%(excluded_product)s
              AND (%(coupons)s::text[] IS NULL OR r.kupon_id=ANY(%(coupons)s))
              AND a.durum='basarili' AND s.tur IN ('hazir_dmbgn','sabit_dmbgn')
              AND s.skor_zamani<=%(cutoff)s AND (s.veri_kesimi IS NULL OR s.veri_kesimi<=%(cutoff)s)
              AND NOT EXISTS (
                  SELECT 1 FROM vtysp.atamalar x JOIN vtysp.teklifler t USING (teklif_id)
                  JOIN vtysp.skorlar xs USING (skor_id)
                  JOIN vtysp.parti_satirlari xr USING (parti_id, satir_anahtari)
                  WHERE xr.musteri_id=r.musteri_id AND xr.kupon_id=r.kupon_id
              )
            ORDER BY r.musteri_id, r.urun_id, r.kupon_id, s.skor_zamani DESC,
                     s.kaynak_toplama_sirasi DESC NULLS LAST, s.skor_id
        ), ozet AS (
            SELECT urun_id, kupon_id, count(*) AS kisi_sayisi, avg(skor)::float AS ortalama
            FROM son_skorlar GROUP BY urun_id, kupon_id
        )
        SELECT o.*, u.ad AS urun_adi, k.kombinasyon_id, k.kampanya_id,
               k.indirim_tutari::text, k.minimum_sepet_tutari::text, c.para_birimi
        FROM ozet o
        JOIN vtysp.urunler u USING (urun_id)
        JOIN vtysp.kuponlar q USING (kupon_id)
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        JOIN vtysp.kampanyalar c USING (kampanya_id)
        JOIN vtysp.urun_kombinasyonlari uc USING (urun_id, kombinasyon_id)
        WHERE q.atanabilir AND c.aktif AND c.butce>=k.indirim_tutari
          AND NOT EXISTS (
              SELECT 1 FROM vtysp.kume_teklifleri t
              WHERE t.cluster_id=%(cluster)s AND t.urun_id=o.urun_id AND t.kupon_id=o.kupon_id
                AND t.karar='kabul' AND t.gecerlilik_bitisi>%(cutoff)s
          )
        ORDER BY o.ortalama DESC, o.kupon_id, o.urun_id
        LIMIT %(limit)s
    """, dict(cluster=cluster, cutoff=cutoff, product=product, coupons=coupons, limit=limit,
              excluded_product=excluded_product)).fetchall()


def cluster_predictions(dsn, cluster=None, *, excluded_product=""):
    if not dsn:
        return dict(kumeler=[], adaylar=[], teklifler=[])
    with db_connect(dsn, row_factory=dict_row) as conn:
        groups = conn.execute("""
            SELECT cluster_id, segment_adi FROM vtysp.musteri_kumeleri ORDER BY cluster_id
        """).fetchall()
        if cluster is None:
            return dict(kumeler=groups, adaylar=[], teklifler=[])
        scores = cluster_scores(conn, cluster, datetime.now(timezone.utc), limit=30,
                                excluded_product=excluded_product)
        offers = conn.execute("""
            SELECT t.teklif_id::text, t.urun_id, u.ad AS urun_adi, t.kupon_id,
                   k.kampanya_id, t.ortalama_skor::float, t.skorlanan_kisi_sayisi,
                   k.indirim_tutari::text, k.minimum_sepet_tutari::text, c.para_birimi,
                   t.karar, t.olusturma_zamani, t.gecerlilik_bitisi
            FROM vtysp.kume_teklifleri t
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            WHERE t.cluster_id=%s
            ORDER BY t.olusturma_zamani DESC, t.teklif_id DESC LIMIT 30
        """, (cluster,)).fetchall()
    return dict(kumeler=groups, adaylar=scores, teklifler=offers)


def coupon_history(dsn, customer="", scope="", *, category="", cluster=None, sort="kisi", detailed=False):
    if not dsn:
        return dict(kume=None, baglanti=None, kayitlar=[], siralama=[], kumeler=[])
    with db_connect(dsn, row_factory=dict_row) as conn:
        group = connection = None
        if customer:
            group = conn.execute("""
                SELECT m.cluster_id, m.segment_adi FROM vtysp.kullanicilar u
                JOIN vtysp.musteri_kumeleri m ON m.cluster_id=vtysp.musteri_kumesi(u.musteri_id)
                WHERE u.musteri_id=%s
            """, (customer,)).fetchone()
            if not group:
                raise ValueError("Müşteri bulunamadı.")
            connection = conn.execute("""
                SELECT b.musteri_id, p.ad_soyad, b.weight::float AS agirlik
                FROM vtysp.en_guclu_musteri_bagi(%s) b
                LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
            """, (customer,)).fetchone()
        target_customer = "" if scope == "tum" or cluster is not None else customer
        rows = conn.execute(HISTORY, dict(musteri=target_customer, kapsam=scope, kategori=category,
                                          kume=group["cluster_id"] if group else None,
                                          hedef_kume=cluster, ayrinti=detailed)).fetchall()
        result = dict(kume=group, baglanti=connection, kayitlar=rows)
        if detailed:
            effective_sort = "son" if target_customer else sort
            result["siralama"] = conn.execute(ACCEPTANCE_RANKING, dict(
                musteri=target_customer, hedef=scope if scope in ("kisi", "kume") else "",
                kategori=category, kume=cluster, sirala=effective_sort,
            )).fetchall()
            result["kumeler"] = conn.execute("""
                SELECT cluster_id, segment_adi FROM vtysp.musteri_kumeleri ORDER BY cluster_id
            """).fetchall()
            result["kural_kategorileri"] = [row["kategori_adi"] for row in conn.execute("""
                SELECT DISTINCT kategori_adi FROM vtysp.kapsamli_kuponlar WHERE kategori_adi IS NOT NULL
            """)]
        return result


def check_target(conn, cluster, customer, product, coupons):
    # Aynı kümede iki eşzamanlı yayının mükerrer kayıt oluşturmasını önle.
    conn.execute("SELECT 1 FROM vtysp.musteri_kumeleri WHERE cluster_id=%s FOR NO KEY UPDATE", (cluster,))
    if customer and not conn.execute("""
        SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s AND vtysp.musteri_kumesi(musteri_id)=%s
    """, (customer, cluster)).fetchone():
        raise ValueError("Müşterinin kümesi değişti. Kupon girişini yenileyin.")
    if conn.execute("""
        SELECT 1 FROM vtysp.kume_teklifleri
        WHERE cluster_id=%s AND urun_id=%s AND kupon_id=ANY(%s)
          AND karar='kabul' AND gecerlilik_bitisi>now() LIMIT 1
    """, (cluster, product, coupons)).fetchone():
        raise ValueError("Seçtiğiniz kuponlardan biri bu küme için zaten aktif olarak tanımlı.")


def accepted_cluster_offers(dsn):
    if not dsn:
        raise ValueError("Küme teklifleri için PostgreSQL bağlantısı gerekli.")
    with db_connect(dsn, row_factory=dict_row) as conn:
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
        with db_connect(dsn, row_factory=dict_row) as conn:
            offer = conn.execute("SELECT * FROM vtysp.kume_teklifleri WHERE teklif_id=%s FOR UPDATE", (payload["teklif_id"],)).fetchone()
            if not offer:
                raise ValueError("Küme teklifi bulunamadı.")
            if offer["karar"] and offer["karar"] != payload["islem"]:
                raise ValueError("Küme teklifi daha önce karara bağlandı.")
            if not offer["karar"]:
                if payload["islem"] == "kabul":
                    check_target(conn, offer["cluster_id"], None, offer["urun_id"], [offer["kupon_id"]])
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
        with db_connect(dsn, row_factory=dict_row) as conn:
            check_target(conn, cluster, payload.get("musteri"), product, coupons)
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
                      AND c.butce >= k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%%' FOR SHARE OF q, k, c
                """, (cid, product)).fetchone()
                if not terms:
                    raise ValueError("Seçilen kuponlardan biri bu ürün için uygun değil.")
                start, end = periods[cid]
                tid = str(uuid4())
                conn.execute("""
                    INSERT INTO vtysp.kume_teklifleri (
                        teklif_id, cluster_id, urun_id, kombinasyon_id, kupon_id,
                        teklif_kesimi, gecerlilik_baslangici, gecerlilik_bitisi, ortalama_skor,
                        skorlanan_kisi_sayisi, kume_uye_sayisi, yontem, karar, karar_zamani, referans_musteri_id
                    )
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,0,0,%s,'elle_kume_tanimi_v1','kabul',now(),%s)
                """, (tid, cluster, product, terms["kombinasyon_id"], cid, parsed, start, end, members,
                      payload.get("musteri")))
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
    with db_connect(dsn, row_factory=dict_row) as conn:
        members = conn.execute("""
            SELECT count(*) AS sayi FROM vtysp.kullanicilar WHERE vtysp.musteri_kumesi(musteri_id)=%s
        """, (cluster,)).fetchone()["sayi"]
        rows = cluster_scores(conn, cluster, parsed, product, coupons)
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
    return {"kume": cluster, "uye_sayisi": members, "adaylar": [
        {key: row[key] for key in ("kupon_id", "kisi_sayisi", "ortalama")} for row in rows
    ], "teklif": offer}
