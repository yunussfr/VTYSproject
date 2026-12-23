"""Demo offer selection, decisions and analysis."""
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal
from threading import Lock
from uuid import uuid4

import psycopg
from autokdd.db import connect as db_connect
from .queries import query
from psycopg.rows import dict_row

from .elle import ROOT, validate

POOL = (ROOT / "sql/sorgular/teklif_adaylari.sql").read_text(encoding="utf-8")
SQL = f"SELECT * FROM ({POOL}) AS aday WHERE parti_id=%s AND musteri_id=%s AND urun_id=%s"
UNSHOWN = SQL + " AND NOT EXISTS (SELECT 1 FROM vtysp.teklifler t WHERE t.skor_id=aday.skor_id)"
PENDING = f"""
    SELECT a.*, t.teklif_id, t.sira, t.secim_gerekcesi
    FROM ({SQL}) a JOIN vtysp.teklifler t USING (skor_id)
    WHERE t.karar IS NULL ORDER BY t.sira DESC, t.teklif_id LIMIT 1
"""
HISTORY = (ROOT / "sql/sorgular/teklif_kararlari.sql").read_text(encoding="utf-8")
ACCEPT = (ROOT / "sql/sorgular/teklif_kabul.sql").read_text(encoding="utf-8")
PREVIEWS = OrderedDict()
LOCK = Lock()


class OfferError(ValueError):
    pass


def better(row, previous):
    discount, limit = row["indirim_tutari"], row["minimum_sepet_tutari"]
    old_discount, old_limit = previous["indirim_tutari"], previous["minimum_sepet_tutari"]
    return (row["para_birimi"] == previous["para_birimi"]
            and row["kombinasyon_id"] != previous["kombinasyon_id"]
            and discount >= old_discount and limit <= old_limit
            and (discount > old_discount or limit < old_limit))


def ranking_key(row):
    return -row["skor"], row["indirim_tutari"], row["kombinasyon_id"], row["kupon_id"]


def choose(rows, previous=None):
    pool = [r for r in rows if previous is None or better(r, previous)]
    if not pool:
        return None
    pool.sort(key=ranking_key)
    best = pool[0].copy()
    reason = "En yüksek skor"
    if len(pool) == 1:
        reason = "Tek uygun aday"
    elif best["skor"] == pool[1]["skor"]:
        reason = ("Eşit skorda düşük indirim maliyeti"
                  if best["indirim_tutari"] != pool[1]["indirim_tutari"]
                  else "Eşit skor ve maliyette sabit kombinasyon sırası")
    best.update(teklif_id=uuid4().hex, sira=2 if previous else 1, secim_gerekcesi=reason)
    return best


def preview_rows(batch, customer, product):
    if not isinstance(batch, dict) or validate(batch)["hatalar"] or not batch.get("teklif_kesimi"):
        raise OfferError("Önce demo partisini doğrulayın.")
    cutoff = datetime.fromisoformat(batch["teklif_kesimi"])
    for row in batch["satirlar"]:
        score = row.get("skor_bilgisi")
        if not score or row["musteri_id"] != customer or row["urun_id"] != product:
            continue
        if score.get("veri_kesimi") and datetime.fromisoformat(score["veri_kesimi"]) > cutoff:
            continue
        yield dict(row, parti_id=batch["parti_id"], skor=Decimal(str(score["skor"])),
                   tur=score["tur"], skor_kaynagi=score["skor_kaynagi"], model_kosu_id=score["kosu_id"],
                   indirim_tutari=Decimal(row["indirim_tutari"]),
                   minimum_sepet_tutari=Decimal(row["minimum_sepet_tutari"]))


def preview(action, request):
    if action == "ilk":
        rows = list(preview_rows(request.get("parti"), request.get("musteri_id"), request.get("urun_id")))
        offer = choose(rows)
        history = []
    else:
        state = PREVIEWS.get(request["teklif_id"])
        if state and action == "kabul" and state["offer"]["karar"] == "kabul":
            return None
        if not state or state["closed"]:
            raise OfferError("Teklif kapanmış veya önizleme süresi dolmuş.")
        old, rows = state["offer"], state["rows"]
        history = state["history"]
        if action == "kabul":
            if old["karar"]:
                raise OfferError("Reddedilen teklif kabul edilemez.")
            old.update(karar="kabul", puan=10 if old["kampanya_id"] == "b02-puan" else None)
            state["closed"] = True
            return None
        if action == "ret":
            old["karar"] = "ret"
            state["closed"] = old["sira"] == 2
            return None
        if old["sira"] != 1:
            raise OfferError("İkinci bir karşı teklif istenemez.")
        old.update(karar="ret", yeni_istek=True)
        state["closed"] = True
        offer = choose(rows, old)
    if offer:
        offer.update(karar=None, yeni_istek=False, atandi=False, puan=None)
        history.append(offer)
        PREVIEWS[offer["teklif_id"]] = dict(offer=offer, rows=rows, closed=False, history=history)
        if len(PREVIEWS) > 128:
            PREVIEWS.popitem(last=False)
    return offer


def accept(conn, previous):
    if previous["karar"] == "kabul":
        return
    if previous["karar"] is not None:
        raise OfferError("Reddedilen teklif kabul edilemez.")
    # Serialize competing assignments for this customer, then recheck eligibility.
    query(conn, "musteri_kilitle", "SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR UPDATE",
                 (previous["musteri_id"],))
    campaign = query(conn, "kampanya_kilitle", """
        SELECT c.odul_puani
        FROM vtysp.kampanyalar c
        JOIN vtysp.kombinasyonlar k USING (kampanya_id)
        JOIN vtysp.kuponlar q USING (kombinasyon_id)
        WHERE c.kampanya_id=%s AND q.kupon_id=%s
        FOR SHARE OF c, k, q
    """, (previous["kampanya_id"], previous["kupon_id"])).fetchone()
    scope = (previous["parti_id"], previous["musteri_id"], previous["urun_id"])
    if not campaign or not any(r["skor_id"] == previous["skor_id"] for r in query(conn, "uygunluk_kontrol", SQL, scope)):
        raise OfferError("Kupon artık atanabilir değil. Yeni bir teklif oluşturun.")
    points = campaign["odul_puani"]
    counts = query(conn, "kabul", ACCEPT, {"teklif_id": previous["teklif_id"], "puan": points}).fetchone()
    if counts["atama_sayisi"] != 1 or counts["odul_sayisi"] != int(points is not None):
        raise OfferError("Kabul işlemi tamamlanamadı.")


def stored(conn, action, request):
    previous = None
    selected_list = request.get("secilen_adaylar") is True
    if action == "ilk":
        scope = (request["parti_id"], request["musteri_id"], request["urun_id"])
    else:
        previous = query(conn, "teklif_kilitle", """
            SELECT t.*, r.parti_id, r.musteri_id, r.urun_id, r.kupon_id,
                   k.kombinasyon_id, k.kampanya_id,
                   k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
            FROM vtysp.teklifler t
            JOIN vtysp.skorlar s USING (skor_id)
            JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            WHERE t.teklif_id=%s FOR UPDATE OF t
        """, (request["teklif_id"],)).fetchone()
        if action == "kabul" and previous:
            return accept(conn, previous)
        if not previous or previous["karar"] == "kabul" or previous["yeni_teklif_istek_zamani"]:
            raise OfferError("Teklif bulunamadı veya akış kapandı.")
        if action == "yeni" and previous["sira"] != 1:
            raise OfferError("İkinci bir karşı teklif istenemez.")
        query(conn, "ret", """
            UPDATE vtysp.teklifler SET karar='ret', karar_zamani=coalesce(karar_zamani, teklif_zamani),
                yeni_teklif_istek_zamani=CASE WHEN %s THEN coalesce(karar_zamani, teklif_zamani) END
            WHERE teklif_id=%s
        """, (action == "yeni", previous["teklif_id"]))
        if action == "ret":
            return None
        scope = (previous["parti_id"], previous["musteri_id"], previous["urun_id"])
    if selected_list:
        query(conn, "teklif_partisi_kilitle", "SELECT 1 FROM vtysp.veri_partileri WHERE parti_id=%s FOR UPDATE", (scope[0],))
        if action == "ilk":
            pending = query(conn, "acik_teklif", PENDING, scope).fetchone()
            if pending:
                return pending
    offer = choose(query(conn, "aday_sec", UNSHOWN if selected_list else SQL, scope).fetchall(), previous)
    if offer:
        query(conn, "teklif_ekle", """
            INSERT INTO vtysp.teklifler
                (teklif_id, skor_id, onceki_teklif_id, sira, teklif_zamani, secim_gerekcesi)
            VALUES (%s,%s,%s,%s,%s,%s)
        """, (offer["teklif_id"], offer["skor_id"], previous and previous["teklif_id"],
              offer["sira"], offer["teklif_kesimi"], offer["secim_gerekcesi"]))
    return offer


def serial(row):
    return {key: str(value) if isinstance(value, (Decimal, datetime)) else value
            for key, value in row.items() if key != "skor_bilgisi"}


def archive_options(dsn, customer="demo-musteri-001"):
    if not dsn or not customer:
        return None
    with db_connect(dsn, row_factory=dict_row) as conn:
        archive = query(conn, "dmbgn_partisi", """
            SELECT p.parti_id, a.kosu_id, r.urun_id
            FROM vtysp.veri_partileri p
            JOIN vtysp.autokdd_kosulari a USING (parti_id)
            JOIN vtysp.parti_satirlari r USING (parti_id, kosu_id)
            JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
            WHERE p.kaynak='dmbgn' AND r.musteri_id=%s AND r.urun_id='demo-urun-001'
              AND a.durum='basarili' AND s.tur='hazir_dmbgn'
            ORDER BY s.skor_zamani DESC, (p.parti_id LIKE 'dmbgn-arsiv-%%') DESC,
                     a.baslangic DESC, a.kosu_id DESC
            LIMIT 1
        """, (customer,)).fetchone()
        if not archive:
            return None
        scope = (archive["parti_id"], customer, archive["urun_id"])
        candidates = query(conn, "dmbgn_adaylari", SQL, scope).fetchall()
    ranked = list(map(serial, sorted(candidates, key=ranking_key)))
    batch = dict(parti_id=archive["parti_id"], kaynak="dmbgn", satirlar=ranked)
    return dict(parti=batch, kosu_id=archive["kosu_id"], adaylar=ranked)


def customer_page(dsn, after, search=""):
    if not dsn:
        return dict(toplam=0, musteriler=[], sonraki=None)
    with db_connect(dsn, row_factory=dict_row) as conn:
        filter_sql = """
            strpos(lower(k.musteri_id), lower(%(search)s)) > 0
            OR strpos(lower(k.kaynak_kullanici_id), lower(%(search)s)) > 0
            OR strpos(lower(p.ad_soyad), lower(%(search)s)) > 0
        """
        source = "vtysp.kullanicilar k LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)"
        params = dict(search=search, after=after)
        total = query(conn, "musteri_sayisi", f"SELECT count(*) AS n FROM {source} WHERE {filter_sql}",
                      params).fetchone()["n"]
        customers = query(conn, "musteri_sayfasi", f"""
            SELECT k.musteri_id, p.ad_soyad, p.sehir FROM {source}
            WHERE k.musteri_id > %(after)s AND ({filter_sql})
            ORDER BY k.musteri_id LIMIT 21
        """, params).fetchall()
    page = customers[:20]
    ids = [row["musteri_id"] for row in page]
    # musteriler kimlik listesi olarak kalır; ad ve şehir ayrı alanda gelir.
    details = {row["musteri_id"]: {"ad_soyad": row["ad_soyad"], "sehir": row["sehir"]} for row in page}
    return dict(toplam=total, musteriler=ids, bilgiler=details, sonraki=ids[-1] if len(customers) > 20 else None)


def accepted_offers(dsn, customer):
    if not dsn or not customer:
        return []
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = query(conn, "musteri_kabul_gecmisi", """
            SELECT r.kupon_id, r.urun_id,
                   coalesce(CASE WHEN kk.urun_kapsami = 'kategori' THEN kk.kategori_adi || ' kategorisi'
                                 WHEN kk.urun_kapsami = 'tum_urunler' THEN 'Tüm ürünler' END,
                            u.ad) AS urun_adi,
                   coalesce(kk.urun_kapsami, 'urun') AS urun_kapsami,
                   kk.kategori_adi,
                   coalesce(kk.surekli, false) AS surekli,
                   kk.kural_id::text AS kural_id,
                   k.indirim_tutari, k.minimum_sepet_tutari,
                   r.gecerlilik_baslangici, r.gecerlilik_bitisi,
                   EXISTS (SELECT 1 FROM vtysp.vitrin_olaylari v WHERE v.teklif_id=t.teklif_id AND v.olay_turu='siparis_ver') AS kullanildi,
                   c.para_birimi, s.skor, s.tur, a.atama_zamani, o.puan,
                   t.teklif_id, r.parti_id, r.kosu_id, s.model_kosu_id
            FROM vtysp.atamalar a JOIN vtysp.teklifler t USING (teklif_id)
            JOIN vtysp.skorlar s USING (skor_id)
            JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            LEFT JOIN vtysp.oduller o USING (teklif_id)
            LEFT JOIN vtysp.kapsamli_kupon_kararlari kd ON kd.teklif_id = t.teklif_id AND kd.karar = 'kabul'
            LEFT JOIN vtysp.kapsamli_kuponlar kk ON kk.kural_id = kd.kural_id
            WHERE t.karar='kabul' AND r.musteri_id=%s
            ORDER BY a.atama_zamani DESC, t.teklif_id
        """, (customer,)).fetchall()
    return list(map(serial, rows))


def analysis(conn, key, selected_list=False):
    history = query(conn, "teklif_gecmisi", HISTORY, (key,)).fetchall()
    first = history[0]
    candidates = query(conn, "aday_analizi", """
        SELECT DISTINCT ON (r.kupon_id) r.kupon_id, k.indirim_tutari, k.minimum_sepet_tutari,
               s.skor, s.tur, s.skor_kaynagi, s.model_kosu_id, r.kosu_id,
               r.kaynak_oturum_id, s.kaynak_toplama_sirasi,
               EXISTS (SELECT 1 FROM vtysp.teklifler t WHERE t.skor_id = s.skor_id) AS gosterildi,
               (SELECT t.karar FROM vtysp.teklifler t WHERE t.skor_id = s.skor_id
                ORDER BY t.teklif_zamani DESC LIMIT 1) AS son_karar
        FROM vtysp.parti_satirlari r
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        LEFT JOIN vtysp.skorlar s USING (parti_id, satir_anahtari)
        WHERE r.parti_id=%s AND r.musteri_id=%s AND r.urun_id=%s
        ORDER BY r.kupon_id, s.kaynak_toplama_sirasi DESC NULLS LAST, s.skor_zamani DESC, r.satir_anahtari
    """, (first["parti_id"], first["musteri_id"], first["urun_id"])).fetchall()
    scope = (first["parti_id"], first["musteri_id"], first["urun_id"])
    counter_open = len(history) == 1 and not first["yeni_istek"] and first["karar"] != "kabul"
    eligible = []
    if selected_list or counter_open:
        eligible = query(conn, "karsi_teklif_uygunlugu", UNSHOWN if selected_list else SQL, scope).fetchall()
    details = dict(gecmis=list(map(serial, history)), adaylar=list(map(serial, candidates)),
                   karsi_teklif_var=counter_open and any(better(row, first) for row in eligible))
    if selected_list:
        details["sonraki_teklif_var"] = bool(eligible)
    return details


def handle(request, dsn=None):
    action = request.get("islem")
    fields = ("parti_id", "musteri_id", "urun_id") if action == "ilk" else ("teklif_id",)
    if action not in ("ilk", "ret", "yeni", "kabul") or any(
            not isinstance(request.get(k), str) or not request[k] for k in fields):
        raise OfferError("Geçersiz teklif isteği.")
    details = {}
    if dsn:
        with db_connect(dsn, row_factory=dict_row) as conn:
            offer = stored(conn, action, request)
            key = offer["teklif_id"] if offer else request.get("teklif_id")
            if key:
                details = analysis(conn, key, request.get("secilen_adaylar") is True)
    else:
        with LOCK:
            offer = preview(action, request)
            key = offer["teklif_id"] if offer else request.get("teklif_id")
            if key:
                state = PREVIEWS[key]
                details["gecmis"] = list(map(serial, state["history"]))
                details["karsi_teklif_var"] = not state["closed"] and len(state["history"]) == 1 and any(
                    better(row, state["offer"]) for row in state["rows"])
    result = dict(kalici=bool(dsn), **details)
    if offer:
        result.update(durum="teklif", teklif=serial(offer))
    else:
        result["durum"] = {"ret": "reddedildi", "kabul": "kabul_edildi"}.get(action, "aday_yok")
    return result
